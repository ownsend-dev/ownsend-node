// End-to-end against a real Ownsend install. Skipped unless these are set (use a SANDBOX key, os_test_…, so nothing is
// delivered): OWNSEND_E2E_BASE_URL, OWNSEND_E2E_KEY, OWNSEND_E2E_FROM (an address on a domain granted to the app),
// OWNSEND_E2E_TO. Run: npm run test:e2e
import { describe, it, expect } from "vitest";
import { Ownsend } from "../src/index";

const { OWNSEND_E2E_BASE_URL: base, OWNSEND_E2E_KEY: key, OWNSEND_E2E_FROM: from, OWNSEND_E2E_TO: to } = process.env;
const run = !!(base && key && from && to);

describe.skipIf(!run)("e2e against a real install", () => {
  const os = run ? new Ownsend(key, { baseUrl: base }) : (null as unknown as Ownsend);
  const email = () => ({ from: from!, to: to!, subject: `ownsend-node e2e ${new Date().toISOString()}`, text: "Sent by the SDK's end-to-end test." });

  it("send, get, and an idempotent replay", async () => {
    const ik = `e2e-${crypto.randomUUID()}`;
    const e = email();
    const r = await os.emails.send(e, { idempotencyKey: ik });
    expect(r.error).toBeNull();
    const again = await os.emails.send(e, { idempotencyKey: ik });
    expect(again.data).toMatchObject({ id: r.data!.id, replayed: true });
    const got = await os.emails.get(r.data!.id);
    expect(got.data).toMatchObject({ object: "email", id: r.data!.id });
  });

  it("schedule, reschedule, cancel", async () => {
    const r = await os.emails.send({ ...email(), scheduledAt: "in 1 hour" });
    expect(r.error).toBeNull();
    expect((await os.emails.update({ id: r.data!.id, scheduledAt: "in 2 hours" })).error).toBeNull();
    expect((await os.emails.cancel(r.data!.id)).error).toBeNull();
    expect((await os.emails.get(r.data!.id)).data?.last_event).toBe("canceled");
  });

  it("batch strict and permissive", async () => {
    const ok = await os.batch.send([email(), email()]);
    expect(ok.data?.data).toHaveLength(2);
    const perm = await os.batch.send([email(), { ...email(), from: "nobody@invalid.example" }], { validation: "permissive" });
    expect(perm.data?.data).toHaveLength(1);
    expect(perm.data?.errors?.[0]?.index).toBe(1);
  });

  it("inbound list answers", async () => {
    const r = await os.inbound.list({ limit: 5 });
    expect(r.error).toBeNull();
    expect(r.data?.object).toBe("list");
  });

  it("a bad key is invalid_api_key", async () => {
    const bad = new Ownsend("os_live_00000000_" + "x".repeat(43), { baseUrl: base });
    expect((await bad.emails.get("em_x")).error?.name).toBe("invalid_api_key");
  });
});
