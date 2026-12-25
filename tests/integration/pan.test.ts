/** Encrypted PANs in the database: what is stored, duplicates, and the backfill script. */
import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import * as actions from "@/lib/actions";
import { decryptPan, hashPan } from "@/lib/pan";
import { prisma } from "@/lib/prisma";
import { createClientFor, createProspectFor, createUser, form, identifiers, signIn, type TestUser } from "./fixtures";

const today = new Date().toISOString().slice(0, 10);
const fields = (pan: string) => ({ pan, kycStatus: "VERIFIED", aum: 1000, onboardingDate: today });
const only = () => prisma.client.findFirstOrThrow();

let a: TestUser;
beforeEach(async () => {
  a = await createUser();
  signIn(a);
});

/** A client as the app saved it before encryption. */
async function oldClient() {
  const { id } = await createClientFor(a);
  return prisma.client.update({ where: { id }, data: { panEncrypted: null, panHash: null } });
}

describe("saving a PAN", () => {
  it("adding a client and onboarding a prospect both store it encrypted and hashed", async () => {
    const first = identifiers();
    await actions.createClient({}, form({ name: "New", phone: first.phone, ...fields(first.pan.toLowerCase()) }));
    const created = await only();
    expect(decryptPan(created.panEncrypted!)).toBe(first.pan);
    expect(created.panHash).toBe(hashPan(first.pan));
    await prisma.client.deleteMany();

    const second = identifiers();
    const prospect = await createProspectFor(a);
    await actions.onboardProspect({}, form({ prospectId: prospect.id, ...fields(second.pan) }));
    const onboarded = await only();
    expect(decryptPan(onboarded.panEncrypted!)).toBe(second.pan);
    expect(onboarded.panHash).toBe(hashPan(second.pan));
  });

  it("refuses the PAN of a client the backfill has not reached", async () => {
    const { pan } = await oldClient();
    expect(await actions.createClient({}, form({ name: "Copy", phone: identifiers().phone, ...fields(pan) }))).toEqual({
      error: "A client with this PAN already exists"
    });
  });

  it("the database refuses a second client with the same hash", async () => {
    const [one, two] = [await createClientFor(a), await createClientFor(a)];
    await expect(prisma.client.update({ where: { id: two.id }, data: { panHash: one.panHash } })).rejects.toThrow();
  });
});

describe("backfill script", () => {
  const run = (mode: "check" | "run", env: Record<string, string> = {}) => {
    const result = spawnSync("npx", ["tsx", "scripts/pan-backfill.ts", mode], {
      env: { ...process.env, ...env },
      encoding: "utf8"
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };

  it("fills empty rows, keeps updatedAt, prints no PAN, and can run again", async () => {
    await createClientFor(a);
    const old = await oldClient();
    expect(run("check")).toMatchObject({ status: 1, output: "clients 2, encrypted 1, empty 1, wrong 0\n" });

    const filled = run("run");
    expect(filled.status).toBe(0);
    expect(filled.output).toContain("clients 2, encrypted 2, empty 0, wrong 0");
    expect(filled.output).not.toContain(old.pan);
    const row = await prisma.client.findUniqueOrThrow({ where: { id: old.id } });
    expect(decryptPan(row.panEncrypted!)).toBe(old.pan);
    expect(row.panHash).toBe(hashPan(old.pan));
    expect(row.updatedAt).toEqual(old.updatedAt);

    expect(run("run").status).toBe(0);
    expect((await prisma.client.findUniqueOrThrow({ where: { id: old.id } })).panEncrypted).toBe(row.panEncrypted);
  }, 30_000);

  it("writes nothing with a different key or none", async () => {
    await createClientFor(a);
    const old = await oldClient();
    for (const key of [Buffer.alloc(32, 9).toString("base64"), ""]) {
      expect(run("run", { DB_ENCRYPTION_KEY: key }).status).toBe(1);
      expect((await prisma.client.findUniqueOrThrow({ where: { id: old.id } })).panEncrypted).toBeNull();
    }
  }, 30_000);
});
