/**
 * Fills panEncrypted and panHash for clients saved before the app wrote them.
 *
 *   npm run pan:check       read-only: counts, and whether every value reads back
 *   npm run pan:backfill    fill the empty ones, then check
 *
 * Prints counts and client ids, never a PAN. Safe to run again.
 *
 * The key must be the one the app uses, or the app could not read what this
 * writes. So it refuses if any stored value does not read back with this key
 * and, on a deployed database, unless the app has already saved at least one.
 */
import { PrismaClient } from "@prisma/client";
import { decryptPan, encryptPan, hashPan } from "../src/lib/pan";
import { classifyDatabaseTarget, isEphemeral } from "./db-target.mjs";

const prisma = new PrismaClient({ log: [] });

async function check() {
  const clients = await prisma.client.findMany({
    select: { id: true, pan: true, panEncrypted: true, panHash: true }
  });
  const empty = clients.filter((client) => !client.panEncrypted && !client.panHash);
  const filled = clients.filter((client) => client.panEncrypted || client.panHash);
  const wrong = filled.filter((client) => {
    try {
      return decryptPan(client.panEncrypted ?? "") !== client.pan || client.panHash !== hashPan(client.pan);
    } catch {
      return true;
    }
  });
  console.log(`clients ${clients.length}, encrypted ${filled.length}, empty ${empty.length}, wrong ${wrong.length}`);
  if (wrong.length) console.log(`wrong: ${wrong.map((client) => client.id).join(", ")}`);
  return { empty, filled, wrong };
}

async function main() {
  const mode = process.argv[2];
  if (mode !== "check" && mode !== "run") throw new Error("usage: pan-backfill.ts check | run");
  hashPan(""); // a missing or malformed key stops here, even with no clients

  let state = await check();
  if (mode === "run" && state.empty.length) {
    if (state.wrong.length) throw new Error("stored values do not read back with this key; nothing written");
    if (!isEphemeral(classifyDatabaseTarget(process.env.DATABASE_URL)) && !state.filled.length) {
      throw new Error("add one client in the app first, to prove this key is the app's key; nothing written");
    }
    for (const { id, pan } of state.empty) {
      // Raw SQL so updatedAt, which orders the client list, does not change.
      await prisma.$executeRaw`
        UPDATE "clients" SET "panEncrypted" = ${encryptPan(pan)}, "panHash" = ${hashPan(pan)}
        WHERE "id" = ${id} AND "pan" = ${pan} AND "panEncrypted" IS NULL AND "panHash" IS NULL`;
    }
    state = await check();
  }
  if (state.wrong.length || state.empty.length) process.exitCode = 1;
}

main()
  .catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
