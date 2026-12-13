import { describe, it, expect, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { Ownsend, OwnsendConfigError, type InboundEvent, OwnsendRequestError, WebhookVerificationError, normalizeBaseUrl, ErrorNames, VERSION, type EmailEvent } from "../src/index";

interface Seen { method: string; url: string; headers: Record<string, string>; body: unknown }
let seen: Seen[] = [];
let answers: (Response | Error | ((s: Seen) => Response))[] = [];

const fakeFetch: typeof fetch = async (input, init) => {
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
  const s: Seen = { method: init?.method ?? "GET", url: String(input), headers, body: init?.body ? JSON.parse(String(init.body)) : undefined };
  seen.push(s);
  const a = answers.shift();
  if (!a) throw new Error("no answer queued");
  if (a instanceof Error) throw a;
  return typeof a === "function" ? a(s) : a;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "X-Ownsend-Request-Id": "req_123", ...headers } });

const KEY = "os_test_0123abcd_" + "k".repeat(43);
let os: Ownsend;
beforeEach(() => { seen = []; answers = []; os = new Ownsend(KEY, { baseUrl: "https://mail.example.com", fetch: fakeFetch }); });

describe("client", () => {
  it.each([
    ["https://mail.example.com", "https://mail.example.com/api"],
    ["https://mail.example.com/", "https://mail.example.com/api"],
    ["https://mail.example.com/api", "https://mail.example.com/api"],
    ["https://mail.example.com/api/", "https://mail.example.com/api"],
    ["https://mail.example.com:8443", "https://mail.example.com:8443/api"],
    [" https://mail.example.com ", "https://mail.example.com/api"],
    ["http://localhost:8787", "http://localhost:8787/api"],
    ["http://127.0.0.1:8787/api", "http://127.0.0.1:8787/api"],
  ])("normalises %s", (input, out) => expect(normalizeBaseUrl(input)).toBe(out));

  it.each(["http://mail.example.com", "ftp://x.example.com", "not a url", "https://x.example.com/api?x=1", "https://x.example.com/#f"])("refuses base URL %s", (input) => {
    expect(() => normalizeBaseUrl(input)).toThrow(OwnsendConfigError);
  });

  it("needs a key and a base URL, from arguments or the environment", () => {
    const saved = { k: process.env.OWNSEND_API_KEY, b: process.env.OWNSEND_BASE_URL };
    try {
      delete process.env.OWNSEND_API_KEY; delete process.env.OWNSEND_BASE_URL;
      expect(() => new Ownsend(undefined, { baseUrl: "https://a.example.com", fetch: fakeFetch })).toThrow(/OWNSEND_API_KEY/);
      expect(() => new Ownsend(KEY, { fetch: fakeFetch })).toThrow(/self-hosted/);
      process.env.OWNSEND_API_KEY = KEY; process.env.OWNSEND_BASE_URL = "https://env.example.com";
      expect(new Ownsend(undefined, { fetch: fakeFetch }).baseUrl).toBe("https://env.example.com/api");
    } finally {
      if (saved.k === undefined) delete process.env.OWNSEND_API_KEY; else process.env.OWNSEND_API_KEY = saved.k;
      if (saved.b === undefined) delete process.env.OWNSEND_BASE_URL; else process.env.OWNSEND_BASE_URL = saved.b;
    }
  });

  it("extra headers in any case cannot replace or double the key", async () => {
    os = new Ownsend(KEY, { baseUrl: "https://mail.example.com", fetch: fakeFetch, headers: { authorization: "Bearer wrong", ACCEPT: "text/html" } });
    answers.push(json(200, { object: "email", id: "em_1" }));
    await os.emails.get("em_1");
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(seen[0]!.headers.accept).toBe("application/json");
  });

  it("calls fetch as a plain function, as Workers and browsers require", async () => {
    let self: unknown = "unset";
    const strictFetch = function (this: unknown, i: RequestInfo | URL, init?: RequestInit) { self = this; return fakeFetch(i, init); } as typeof fetch;
    os = new Ownsend(KEY, { baseUrl: "https://mail.example.com", fetch: strictFetch });
    answers.push(json(200, { object: "email", id: "em_1" }));
    await os.emails.get("em_1");
    expect(self).toBeUndefined();
  });

  it("sends the key, JSON headers and its user agent; extra headers cannot replace the key", async () => {
    os = new Ownsend(KEY, { baseUrl: "https://mail.example.com", fetch: fakeFetch, headers: { "X-Trace": "1", Authorization: "Bearer other" } });
    answers.push(json(200, { object: "email", id: "em_1" }));
    await os.emails.get("em_1");
    expect(seen[0]!.headers).toMatchObject({ authorization: `Bearer ${KEY}`, accept: "application/json", "user-agent": `ownsend-node/${VERSION}`, "x-trace": "1" });
    expect(seen[0]!.headers["content-type"]).toBeUndefined();
  });
});

describe("emails", () => {
  it("send: Resend-style camelCase becomes Ownsend's wire format; bytes become base64; the idempotency key is a header", async () => {
    answers.push(json(200, { id: "em_1", message_id: "<m@x>" }));
    const at = new Date("2026-12-20T09:00:00Z");
    const r = await os.emails.send({
      from: "Shop <noreply@mail.example.com>", to: "ann@example.org", cc: ["c@example.org"], replyTo: "help@example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi",
      headers: { "X-Order": "1" }, tags: [{ name: "order", value: "1" }], scheduledAt: at,
      attachments: [
        { filename: "a.txt", content: new TextEncoder().encode("hello"), contentType: "text/plain" },
        { filename: "logo.png", path: "https://cdn.example.com/logo.png", contentId: "logo" },
        { filename: "b.bin", content: "AAEC", content_type: "application/octet-stream" },
        { filename: "c.bin", content: new Uint8Array([255, 0, 1]).buffer },
      ],
    }, { idempotencyKey: "order-1" });
    expect(r).toEqual({ data: { id: "em_1", message_id: "<m@x>" }, error: null });
    expect(seen[0]).toMatchObject({ method: "POST", url: "https://mail.example.com/api/emails" });
    expect(seen[0]!.headers).toMatchObject({ "content-type": "application/json", "idempotency-key": "order-1" });
    expect(seen[0]!.body).toEqual({
      from: "Shop <noreply@mail.example.com>", to: "ann@example.org", cc: ["c@example.org"], reply_to: "help@example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi",
      headers: { "X-Order": "1" }, tags: [{ name: "order", value: "1" }], scheduled_at: "2026-12-20T09:00:00.000Z",
      attachments: [
        { filename: "a.txt", content: "aGVsbG8=", content_type: "text/plain" },
        { filename: "logo.png", path: "https://cdn.example.com/logo.png", content_id: "logo" },
        { filename: "b.bin", content: "AAEC", content_type: "application/octet-stream" },
        { filename: "c.bin", content: "/wAB" },
      ],
    });
  });

  it("send: unknown attachment keys reach the server so it can name them", async () => {
    answers.push(json(422, { statusCode: 422, name: "validation_error", message: "attachments[0].disposition is not a field" }));
    await os.emails.send({ to: "a@example.org", attachments: [{ filename: "a.txt", content: "AA==", ...({ disposition: "inline" } as object) }] });
    expect((seen[0]!.body as any).attachments).toEqual([{ filename: "a.txt", content: "AA==", disposition: "inline" }]);
  });

  it("send: snake_case wins over camelCase; no idempotency header unless asked; a template goes as is", async () => {
    answers.push(json(200, { id: "em_2", message_id: "<m@x>" }));
    await os.emails.send({ to: ["a@example.org"], reply_to: "snake@example.com", replyTo: "camel@example.com", scheduled_at: "in 10 min", scheduledAt: "never", template: { id: "welcome", variables: { NAME: "Ann", N: 3 } } });
    expect(seen[0]!.body).toEqual({ to: ["a@example.org"], reply_to: "snake@example.com", scheduled_at: "in 10 min", template: { id: "welcome", variables: { NAME: "Ann", N: 3 } } });
    expect(seen[0]!.headers["idempotency-key"]).toBeUndefined();
  });

  it("send: a 202 is data with status unknown; a replay says so", async () => {
    answers.push(json(202, { id: "em_3", status: "unknown" }));
    expect(await os.emails.send({ to: "a@example.org" })).toEqual({ data: { id: "em_3", status: "unknown" }, error: null });
    answers.push(json(200, { id: "em_1", message_id: "<m@x>" }, { "Idempotent-Replayed": "true" }));
    expect((await os.emails.send({ to: "a@example.org" }, { idempotencyKey: "k" })).data).toEqual({ id: "em_1", message_id: "<m@x>", replayed: true });
    expect(os.emails.create).toBeTypeOf("function");
  });

  it("get, update and cancel hit their routes; ids are path-escaped", async () => {
    answers.push(json(200, { object: "email", id: "em_1", ownsend: { recipients: [] } }), json(200, { object: "email", id: "em_1" }), json(200, { object: "email", id: "em_1" }), json(200, { object: "email", id: "em_1" }));
    expect((await os.emails.get("em_1")).data?.id).toBe("em_1");
    await os.emails.update({ id: "em_1", scheduledAt: "in 2 hours" });
    await os.emails.update({ id: "em_1", scheduled_at: new Date("2026-12-20T10:00:00Z") });
    await os.emails.cancel("em/../x");
    expect(seen.map((s) => [s.method, s.url, s.body])).toEqual([
      ["GET", "https://mail.example.com/api/emails/em_1", undefined],
      ["PATCH", "https://mail.example.com/api/emails/em_1", { scheduled_at: "in 2 hours" }],
      ["PATCH", "https://mail.example.com/api/emails/em_1", { scheduled_at: "2026-12-20T10:00:00.000Z" }],
      ["POST", "https://mail.example.com/api/emails/em%2F..%2Fx/cancel", undefined],
    ]);
    await expect(os.emails.update({ id: "em_1" })).rejects.toThrow(OwnsendConfigError);
  });
});

describe("errors", () => {
  it("decodes Ownsend's envelope with the request id and Retry-After", async () => {
    answers.push(json(429, { statusCode: 429, name: "rate_limit_exceeded", message: "Slow down." }, { "Retry-After": "17" }));
    expect(await os.emails.send({ to: "a@example.org" })).toEqual({ data: null, error: { statusCode: 429, name: ErrorNames.rateLimitExceeded, message: "Slow down.", requestId: "req_123", retryAfter: 17 } });
  });

  it("keeps details when the envelope carries them", async () => {
    answers.push(json(422, { statusCode: 422, name: "validation_error", message: "to is required", details: { field: "to" } }));
    expect((await os.emails.send({ to: [] })).error).toMatchObject({ name: "validation_error", details: { field: "to" } });
  });

  it("a non-JSON error is application_error with the status; a network failure is network_error", async () => {
    answers.push(new Response("<html>Bad gateway</html>", { status: 502, statusText: "Bad Gateway" }));
    const r = await os.emails.get("em_1");
    expect(r.error).toMatchObject({ statusCode: 502, name: "application_error" });
    expect(r.error?.message).toMatch(/502 Bad Gateway/);
    answers.push(new TypeError("fetch failed"));
    expect(await os.emails.get("em_1")).toEqual({ data: null, error: { statusCode: null, name: "network_error", message: "fetch failed" } });
  });

  it("a 200 that is not JSON (a wrong base URL serving HTML) is application_error, not a crash", async () => {
    answers.push(new Response("<html></html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    expect((await os.emails.get("em_1")).error).toMatchObject({ statusCode: 200, name: "application_error" });
  });

  it("an HTTP-date Retry-After is not mistaken for seconds", async () => {
    answers.push(json(503, { statusCode: 503, name: "sending_disabled", message: "Off." }, { "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" }));
    const r = await os.emails.send({ to: "a@example.org" });
    expect(r.error?.retryAfter).toBeUndefined();
    expect(r.error?.name).toBe("sending_disabled");
  });
});

describe("batch", () => {
  it("posts the array with validation mode and idempotency key; returns errors in permissive mode", async () => {
    answers.push(json(200, { data: [{ id: "em_1" }], errors: [{ index: 1, message: "emails[1]: to is required" }] }));
    const r = await os.batch.send([{ from: "a@mail.example.com", to: "x@example.org", subject: "s", text: "t", replyTo: "r@example.com" }, { from: "a@mail.example.com", to: [], subject: "s", text: "t" }], { validation: "permissive", idempotencyKey: "b-1" });
    expect(r.data).toEqual({ data: [{ id: "em_1" }], errors: [{ index: 1, message: "emails[1]: to is required" }] });
    expect(seen[0]).toMatchObject({ method: "POST", url: "https://mail.example.com/api/emails/batch" });
    expect(seen[0]!.headers).toMatchObject({ "x-batch-validation": "permissive", "idempotency-key": "b-1" });
    expect(seen[0]!.body).toEqual([{ from: "a@mail.example.com", to: "x@example.org", subject: "s", text: "t", reply_to: "r@example.com" }, { from: "a@mail.example.com", to: [], subject: "s", text: "t" }]);
    answers.push(json(200, { data: [] }));
    await os.batch.create([]);
    expect(seen[1]!.headers["x-batch-validation"]).toBeUndefined();
  });
});

describe("inbound", () => {
  it("lists with the query it was given, and reads one message, its raw form and an attachment", async () => {
    answers.push(
      json(200, { object: "list", has_more: false, data: [] }),
      json(200, { object: "list", has_more: false, data: [] }),
      json(200, { object: "inbound", id: "in_1" }),
      new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "message/rfc822", "Content-Disposition": 'attachment; filename="in_1.eml"' } }),
      new Response(new Uint8Array([9]), { status: 200, headers: { "Content-Type": "application/pdf", "Content-Disposition": "attachment; filename=\"x.pdf\"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf" } }),
    );
    await os.inbound.list();
    await os.inbound.list({ limit: 50, after: "ic_0" });
    expect((await os.inbound.get("in_1")).data?.id).toBe("in_1");
    const raw = await os.inbound.raw("in_1");
    expect(raw.data).toEqual({ bytes: new Uint8Array([1, 2, 3]), contentType: "message/rfc822", filename: "in_1.eml" });
    const att = await os.inbound.attachment("in_1", 0);
    expect(att.data?.filename).toBe("résumé.pdf");
    expect(seen.map((s) => [s.method, s.url])).toEqual([
      ["GET", "https://mail.example.com/api/inbound"],
      ["GET", "https://mail.example.com/api/inbound?limit=50&after=ic_0"],
      ["GET", "https://mail.example.com/api/inbound/in_1"],
      ["GET", "https://mail.example.com/api/inbound/in_1/raw"],
      ["GET", "https://mail.example.com/api/inbound/in_1/attachments/0"],
    ]);
    expect(seen[3]!.headers.accept).toBe("*/*");
  });

  it("poll walks every page after the cursor and keeps the last cursor", async () => {
    const item = (n: number) => ({ object: "inbound", id: `in_${n}`, cursor: `ic_${n}` });
    answers.push(
      json(200, { object: "list", has_more: true, next_after: "ic_2", data: [item(1), item(2)] }),
      json(200, { object: "list", has_more: true, next_after: "ic_4", data: [item(3), item(4)] }),
      json(200, { object: "list", has_more: false, next_after: "ic_5", data: [item(5)] }),
    );
    const poll = os.inbound.poll("ic_0", { limit: 2 });
    const ids: string[] = [];
    for await (const m of poll) ids.push(m.id);
    expect(ids).toEqual(["in_1", "in_2", "in_3", "in_4", "in_5"]);
    expect(poll.cursor()).toBe("ic_5");
    expect(seen.map((s) => new URL(s.url).searchParams.get("after"))).toEqual(["ic_0", "ic_2", "ic_4"]);
    expect(new URL(seen[0]!.url).searchParams.get("limit")).toBe("2");
  });

  it("poll keeps the server's next_after when it is ahead of the last item", async () => {
    answers.push(json(200, { object: "list", has_more: false, next_after: "ic_7", data: [{ object: "inbound", id: "in_1", cursor: "ic_1" }] }));
    const poll = os.inbound.poll("ic_0");
    for await (const _ of poll) { /* drain */ }
    expect(poll.cursor()).toBe("ic_7");
  });

  it("poll with nothing new keeps the cursor; a failing page throws and the cursor names the last message seen", async () => {
    answers.push(json(200, { object: "list", has_more: false, next_after: "ic_9", data: [] }));
    const quiet = os.inbound.poll("ic_9");
    for await (const _ of quiet) throw new Error("nothing expected");
    expect(quiet.cursor()).toBe("ic_9");

    answers.push(json(200, { object: "list", has_more: true, next_after: "ic_2", data: [{ object: "inbound", id: "in_1", cursor: "ic_1" }, { object: "inbound", id: "in_2", cursor: "ic_2" }] }), json(500, { statusCode: 500, name: "internal_error", message: "boom" }));
    const poll = os.inbound.poll("ic_0");
    const ids: string[] = [];
    await expect((async () => { for await (const m of poll) ids.push(m.id); })()).rejects.toBeInstanceOf(OwnsendRequestError);
    expect(ids).toEqual(["in_1", "in_2"]);
    expect(poll.cursor()).toBe("ic_2");
  });
});

// The server's signer (ownsend-dev src/webhooks.ts signPayload), reimplemented with node:crypto.
const sign = (secrets: string[], body: string, t: number) => [`t=${t}`, ...secrets.map((s) => `v1=${createHmac("sha256", s).update(`${t}.${body}`).digest("hex")}`)].join(",");

describe("webhooks", () => {
  const body = JSON.stringify({ type: "email.delivered", id: "evt_1", created_at: "2026-12-13T00:00:00.000Z", api_version: "2026-12-01", data: { email: { id: "em_1" }, recipient: { address: "a@example.org", status: "delivered" } } });
  const now = 1_765_600_000;

  it("accepts a valid signature and returns the parsed event, from a string or bytes", async () => {
    const ev = await os.webhooks.verify<EmailEvent>({ payload: body, signature: sign(["whsec_a"], body, now), secret: "whsec_a", now });
    expect(ev.type).toBe("email.delivered");
    expect(ev.data.recipient.status).toBe("delivered");
    expect((await os.webhooks.verify({ payload: new TextEncoder().encode(body), signature: sign(["whsec_a"], body, now), secret: "whsec_a", now })).type).toBe("email.delivered");
  });

  it("matches the vectors pinned in ownsend-go (made with the server's own signer)", async () => {
    await expect(os.webhooks.verify({ payload: FIXED_BODY, signature: FIXED_HEADER, secret: "whsec_test_secret_0123456789abcdef", now: 1765016469 })).resolves.toMatchObject({ type: "email.delivered", data: { email: { subject: "Your receipt — café" } } });
    expect(sign(["whsec_test_secret_0123456789abcdef"], FIXED_BODY, 1765016469)).toBe(FIXED_HEADER);
    await expect(os.webhooks.verify({ payload: new TextEncoder().encode(FIXED_BODY), signature: FIXED_HEADER_TWO, secret: "whsec_old_secret", now: 1765016469 })).resolves.toBeTruthy();
    expect(sign(["whsec_new_secret", "whsec_old_secret"], FIXED_BODY, 1765016469)).toBe(FIXED_HEADER_TWO);
    await expect(os.webhooks.verify({ payload: FIXED_BODY, signature: FIXED_HEADER.replace(/.$/, (c) => (c === "0" ? "1" : "0")), secret: "whsec_test_secret_0123456789abcdef", now: 1765016469 })).rejects.toBeInstanceOf(WebhookVerificationError);
  });

  it("during a rotation: two v1 values, either secret works", async () => {
    const sig = sign(["whsec_old", "whsec_new"], body, now);
    await expect(os.webhooks.verify({ payload: body, signature: sig, secret: "whsec_new", now })).resolves.toBeTruthy();
    await expect(os.webhooks.verify({ payload: body, signature: sig, secret: "whsec_old", now })).resolves.toBeTruthy();
    await expect(os.webhooks.verify({ payload: body, signature: sign(["whsec_new"], body, now), secret: ["whsec_x", "whsec_new"], now })).resolves.toBeTruthy();
  });

  it.each([
    ["tampered body", () => ({ payload: body.replace("delivered", "bounced"), signature: sign(["whsec_a"], body, now) })],
    ["wrong secret", () => ({ payload: body, signature: sign(["whsec_b"], body, now) })],
    ["too old", () => ({ payload: body, signature: sign(["whsec_a"], body, now - 301) })],
    ["too far ahead", () => ({ payload: body, signature: sign(["whsec_a"], body, now + 301) })],
    ["no timestamp", () => ({ payload: body, signature: sign(["whsec_a"], body, now).replace(/^t=\d+,/, "") })],
    ["two timestamps", () => ({ payload: body, signature: `t=${now},` + sign(["whsec_a"], body, now) })],
    ["no v1", () => ({ payload: body, signature: `t=${now}` })],
    ["garbage", () => ({ payload: body, signature: "nonsense" })],
    ["empty", () => ({ payload: body, signature: "" })],
    ["missing", () => ({ payload: body, signature: undefined })],
    ["timestamp signed differently", () => ({ payload: body, signature: sign(["whsec_a"], body, now).replace(`t=${now}`, `t=${now - 1}`) })],
  ])("refuses: %s", async (_, make) => {
    await expect(os.webhooks.verify({ ...make(), secret: "whsec_a", now })).rejects.toBeInstanceOf(WebhookVerificationError);
  });

  it.each([["NaN tolerance", { tolerance: NaN }], ["infinite tolerance", { tolerance: Infinity }], ["negative tolerance", { tolerance: -1 }], ["NaN now", { now: NaN }]])("refuses a bad option instead of failing open: %s", async (_, opt) => {
    await expect(os.webhooks.verify({ payload: body, signature: sign(["whsec_a"], body, 1), secret: "whsec_a", now, ...opt })).rejects.toBeInstanceOf(WebhookVerificationError);
  });

  it("tolerance is configurable; at exactly the limit it passes", async () => {
    await expect(os.webhooks.verify({ payload: body, signature: sign(["whsec_a"], body, now - 300), secret: "whsec_a", now })).resolves.toBeTruthy();
    await expect(os.webhooks.verify({ payload: body, signature: sign(["whsec_a"], body, now - 1000), secret: "whsec_a", now, tolerance: 1000 })).resolves.toBeTruthy();
  });

  it("refuses an empty secret instead of verifying with it", async () => {
    await expect(os.webhooks.verify({ payload: body, signature: sign([""], body, now), secret: "", now })).rejects.toThrow(/secret/);
    await expect(os.webhooks.verify({ payload: body, signature: sign(["whsec_a"], body, now), secret: [], now })).rejects.toThrow(/secret/);
  });
});

/** Pinned in ownsend-go/webhook/webhook_test.go, produced with the server's signPayload. Literal values: do not compute. */
const FIXED_BODY = "{\"type\":\"email.delivered\",\"id\":\"evt_em_01M976F6YNPKKBE4TGS9VW0RTG_rc_01M976F6ZQ2X3B_delivered\",\"created_at\":\"2026-12-06T10:21:09.108Z\",\"api_version\":\"2026-12-01\",\"data\":{\"email\":{\"id\":\"em_01M976F6YNPKKBE4TGS9VW0RTG\",\"from\":\"Shop <noreply@mail.example.com>\",\"to\":[\"ann@example.org\"],\"subject\":\"Your receipt — café\",\"created_at\":\"2026-12-06T10:21:04.512Z\",\"message_id\":\"<abc@mail.example.com>\"},\"recipient\":{\"address\":\"ann@example.org\",\"status\":\"delivered\",\"terminal\":true,\"reason\":null,\"at\":\"2026-12-06T10:21:09.108Z\"}}}";
const FIXED_HEADER = "t=1765016469,v1=bc020f92a18c1292efbd34e3891c0055b21994dc9547f6af4d5de13eccfacb40";
const FIXED_HEADER_TWO = "t=1765016469,v1=be2338daa323d2a67c3fd916e73a74f4c84b3bd5a23fe9a5718aaf05f0ca7fb6,v1=34ae2b2d4584266bfeba00004517d98d2e61637be1d9105fb2477a9f0cb4c948";

// Type-level: a narrowed inbound event keeps its fields (compile-time check, run by typecheck).
export function _inboundEventTyping(e: InboundEvent): string[] {
  const id: string = e.data.inbound.id;
  const subject: string | null = e.data.inbound.subject;
  return [id, subject ?? "", ...e.data.inbound.attachments.map((a) => a.filename)];
}
