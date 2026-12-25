/** Encrypted PANs in the database: what is stored, duplicates, and the check script. */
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

describe("saving a PAN", () => {
  it("adding a client and onboarding a prospect both store it encrypted and hashed", async () => {
    const first = identifiers();
    await actions.createClient({}, form({ name: "New", phone: first.phone, ...fields(first.pan.toLowerCase()) }));
    const created = await only();
    expect(decryptPan(created.panEncrypted!)).toBe(first.pan);
    expect(created.panHash).toBe(hashPan(first.pan));
    expect(JSON.stringify(created)).not.toContain(first.pan);
    await prisma.client.deleteMany();

    const second = identifiers();
    const prospect = await createProspectFor(a);
    await actions.onboardProspect({}, form({ prospectId: prospect.id, ...fields(second.pan) }));
    const onboarded = await only();
    expect(decryptPan(onboarded.panEncrypted!)).toBe(second.pan);
    expect(onboarded.panHash).toBe(hashPan(second.pan));
  });

  it("the database refuses a second client with the same hash", async () => {
    const [one, two] = [await createClientFor(a), await createClientFor(a)];
    await expect(prisma.client.update({ where: { id: two.id }, data: { panHash: one.panHash } })).rejects.toThrow();
  });
});

describe("check script", () => {
  const run = (key = process.env.DB_ENCRYPTION_KEY) => {
    const result = spawnSync("npx", ["tsx", "scripts/pan-check.ts"], {
      env: { ...process.env, DB_ENCRYPTION_KEY: key },
      encoding: "utf8"
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };

  it("passes when every PAN reads back, and names the client when one does not", async () => {
    const [good, bad] = [await createClientFor(a), await createClientFor(a)];
    expect(run()).toEqual({ status: 0, output: "clients 2, wrong 0\n" });
    await prisma.client.update({ where: { id: bad.id }, data: { panEncrypted: good.panEncrypted } });
    expect(run()).toEqual({ status: 1, output: `clients 2, wrong 1\nwrong: ${bad.id}\n` });
  }, 30_000);

  it("fails with a different key or none", async () => {
    await createClientFor(a);
    expect(run(Buffer.alloc(32, 9).toString("base64")).output).toContain("wrong 1");
    expect(run("")).toMatchObject({ status: 1, output: expect.stringContaining("DB_ENCRYPTION_KEY") });
  }, 30_000);
});
