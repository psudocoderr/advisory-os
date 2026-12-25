/**
 * Read-only: does every client's encrypted PAN read back with this key, and
 * match the old plain-text column and the hash? Prints counts and client ids,
 * never a PAN.
 *
 *   npm run pan:check
 */
import { PrismaClient } from "@prisma/client";
import { decryptPan, hashPan } from "../src/lib/pan";

const prisma = new PrismaClient({ log: [] });

async function main() {
  hashPan(""); // a missing or malformed key stops here, even with no clients
  const clients = await prisma.client.findMany({
    select: { id: true, pan: true, panEncrypted: true, panHash: true }
  });
  const wrong = clients.filter((client) => {
    try {
      const pan = decryptPan(client.panEncrypted);
      return client.panHash !== hashPan(pan) || (client.pan !== null && client.pan !== pan);
    } catch {
      return true;
    }
  });
  console.log(`clients ${clients.length}, wrong ${wrong.length}`);
  if (wrong.length) {
    console.log(`wrong: ${wrong.map((client) => client.id).join(", ")}`);
    process.exitCode = 1;
  }
}

main()
  .catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
