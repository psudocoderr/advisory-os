import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { maskPan } from "./format";
import { panSchema } from "./identifiers";

/**
 * Encrypted storage for PANs. `panEncrypted` holds the PAN (AES-256-GCM);
 * `panHash` is a keyed hash that carries the duplicate check and the search,
 * since the same PAN never encrypts to the same text twice.
 *
 * Both keys derive from DB_ENCRYPTION_KEY. Losing it loses the PANs
 * (docs/engineering/runbook.md section 4c).
 */
const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

function key(purpose: "encrypt" | "hash") {
  const secret = Buffer.from(process.env.DB_ENCRYPTION_KEY ?? "", "base64");
  if (secret.length !== 32) {
    throw new Error("DB_ENCRYPTION_KEY must be 32 bytes in base64 (openssl rand -base64 32)");
  }
  return Buffer.from(hkdfSync("sha256", secret, "", `pan:${purpose}:${VERSION}`, 32));
}

export function encryptPan(pan: string) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key("encrypt"), iv, { authTagLength: TAG_BYTES });
  const body = Buffer.concat([cipher.update(pan, "utf8"), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64")}`;
}

/** Throws on a wrong key or on text that was changed. */
export function decryptPan(stored: string) {
  const [version, data] = stored.split(":");
  if (version !== VERSION || !data) throw new Error("Unknown PAN encryption version");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length <= IV_BYTES + TAG_BYTES) throw new Error("Encrypted PAN is too short");
  const decipher = createDecipheriv("aes-256-gcm", key("encrypt"), bytes.subarray(0, IV_BYTES), {
    authTagLength: TAG_BYTES
  });
  decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
  return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES, -TAG_BYTES)), decipher.final()]).toString("utf8");
}

export function hashPan(pan: string) {
  return createHmac("sha256", key("hash")).update(pan).digest("hex");
}

/** Every column that stores a client's PAN; spread into a create. `pan` goes away in a later release. */
export function panColumns(pan: string) {
  return { pan, panEncrypted: encryptPan(pan), panHash: hashPan(pan) };
}

/**
 * Conditions (for an OR) that match a client by full PAN; none when the text is
 * not one, as part of a PAN cannot be matched against a hash. The `pan` match
 * covers rows the backfill has not reached.
 */
export function panMatches(text: string): Prisma.ClientWhereInput[] {
  const parsed = panSchema.safeParse(text);
  return parsed.success ? [{ panHash: hashPan(parsed.data) }, { pan: parsed.data }] : [];
}

/**
 * The PAN as lists show it. One unreadable value must not take the page down,
 * so it shows as dots and is logged, without the value.
 */
export function maskedPan(client: { id: string; pan: string; panEncrypted: string | null }) {
  if (!client.panEncrypted) return maskPan(client.pan);
  try {
    return maskPan(decryptPan(client.panEncrypted));
  } catch (error) {
    console.error(`[pan] cannot decrypt the PAN of client ${client.id}:`, (error as Error).message);
    return maskPan("");
  }
}
