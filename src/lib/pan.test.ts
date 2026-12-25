import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptPan, encryptPan, hashPan, maskedPan, panColumns, panMatches } from "./pan";

const PAN = "ABCDE1234F";
const setKey = (fill: number, bytes = 32) =>
  vi.stubEnv("DB_ENCRYPTION_KEY", Buffer.alloc(bytes, fill).toString("base64"));

beforeEach(() => setKey(1));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("PAN encryption", () => {
  it("round-trips, never stores the PAN, and never repeats itself", () => {
    const [one, two] = [encryptPan(PAN), encryptPan(PAN)];
    expect(decryptPan(one)).toBe(PAN);
    expect(decryptPan(two)).toBe(PAN);
    expect(one).not.toBe(two);
    expect(one).not.toContain(PAN);
    expect(Buffer.from(one.split(":")[1], "base64").includes(PAN)).toBe(false);
  });

  it("refuses changed text at every byte, a wrong key, and text that is not ours", () => {
    const stored = encryptPan(PAN);
    const bytes = Buffer.from(stored.split(":")[1], "base64");
    for (let i = 0; i < bytes.length; i += 1) {
      const changed = Buffer.from(bytes);
      changed[i] ^= 1;
      expect(() => decryptPan(`v1:${changed.toString("base64")}`)).toThrow();
    }
    for (const bad of [PAN, "", "v1:", "v1:AAAA", stored.replace("v1", "v2")]) expect(() => decryptPan(bad)).toThrow();
    setKey(2);
    expect(() => decryptPan(stored)).toThrow();
  });

  it("hashes the same PAN the same way, and differently under another key", () => {
    const hash = hashPan(PAN);
    expect(hashPan(PAN)).toBe(hash);
    expect(hashPan("ABCDE1234G")).not.toBe(hash);
    setKey(2);
    expect(hashPan(PAN)).not.toBe(hash);
  });

  it("throws without a 32-byte key instead of storing plain text", () => {
    for (const bytes of [0, 16, 31, 33]) {
      setKey(1, bytes);
      expect(() => panColumns(PAN)).toThrow("DB_ENCRYPTION_KEY");
    }
  });
});

describe("panMatches", () => {
  it("matches a full PAN however it is typed, and nothing else", () => {
    expect(panMatches(" abcde1234f ")).toEqual([{ panHash: hashPan(PAN) }, { pan: PAN }]);
    for (const text of ["ABCDE", "ABCDE1234", "Meera", "9876543210", ""]) expect(panMatches(text)).toEqual([]);
  });

  it("needs no key for a search that is not a PAN", () => {
    setKey(1, 0);
    expect(panMatches("Meera")).toEqual([]);
  });
});

describe("maskedPan", () => {
  it("masks the encrypted PAN, or the old column before the backfill", () => {
    expect(maskedPan({ id: "c1", pan: "ZZZZZ9999Z", panEncrypted: encryptPan(PAN) })).toBe("ABXXXXXX4F");
    expect(maskedPan({ id: "c1", pan: PAN, panEncrypted: null })).toBe("ABXXXXXX4F");
  });

  it("shows dots for a PAN it cannot read, and logs the client but not the PAN", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const panEncrypted = encryptPan(PAN);
    setKey(2);
    expect(maskedPan({ id: "c1", pan: PAN, panEncrypted })).toBe("••••");
    expect(JSON.stringify(log.mock.calls)).toContain("c1");
    expect(JSON.stringify(log.mock.calls)).not.toContain(PAN);
  });
});
