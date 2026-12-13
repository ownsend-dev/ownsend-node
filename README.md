# ownsend

The official TypeScript/JavaScript client for [Ownsend](https://ownsend.dev), the self-hosted, Resend-compatible transactional email API that runs on your own Cloudflare account.

- Send, read, reschedule and cancel emails; send batches; send templates.
- Read the inbound mail routed to your app, or poll for new mail after a cursor.
- Verify webhook signatures.
- No dependencies. Node 20+, Bun, Deno and Cloudflare Workers (anything with `fetch` and Web Crypto). ESM and CommonJS.
- Server-side only: an API key must not ship to a browser, and Ownsend's API sends no CORS headers.

API reference: <https://ownsend.dev/api/>

## Install

```sh
npm install ownsend
```

## Quick start

Every Ownsend install is its own server, so there is no default base URL: give the client your install's address and an app key from the dashboard (the app's Keys tab).

```ts
import { Ownsend } from "ownsend";
// CommonJS: const { Ownsend } = require("ownsend");

const ownsend = new Ownsend("os_live_…", { baseUrl: "https://mail.example.com" });

const { data, error } = await ownsend.emails.send({
  from: "Shop <noreply@mail.example.com>",
  to: "ann@example.org",
  subject: "Your receipt",
  html: "<p>Thanks for your order.</p>",
  text: "Thanks for your order.",
}, { idempotencyKey: "order-4821-receipt" });

if (error) throw new Error(`${error.name}: ${error.message}`);
console.log(data.id);
```

This version needs Ownsend 0.1.36 or later: that release renamed the response header `error.requestId` is read from, and the `ownsend` object of an email (`courier` before). On an older install both come back empty.

Without arguments the client reads `OWNSEND_API_KEY` and `OWNSEND_BASE_URL`. The base URL may be given with or without `/api`.

Calls return `{ data, error }` and never throw for an API answer, as Resend's SDK does. They throw only for a mistake in your code (no key, no base URL, an http base URL that is not localhost).

## Coming from Resend

Ownsend speaks the part of Resend's API that transactional sending uses, and this SDK keeps Resend's call shapes for it, so most sending code moves over by changing the import and the constructor:

```ts
// import { Resend } from "resend";
// const resend = new Resend("re_…");
import { Ownsend } from "ownsend";
const resend = new Ownsend("os_live_…", { baseUrl: "https://mail.example.com" });

await resend.emails.send({ from, to, subject, html, replyTo, scheduledAt, attachments });
await resend.emails.get(id);
await resend.emails.update({ id, scheduledAt });
await resend.emails.cancel(id);
await resend.batch.send([{ from, to, subject, text }]);
```

Both Resend's camelCase (`replyTo`, `scheduledAt`, `contentType`, `contentId`) and the API's snake_case are accepted; responses come back as the API sends them, in snake_case. What differs:

- The batch option is `validation: "permissive"`, not `batchValidation`.
- No `react` rendering: send `html` and `text`, or a template.
- One reply-to address; unknown fields are refused by the server rather than ignored.
- Responses carry no `headers` field; a replayed send says `replayed: true` instead.
- Webhooks are signed with `Ownsend-Signature`, not Svix: use `ownsend.webhooks.verify` (asynchronous), shown below.
- Only emails, batches and inbound: no domains, audiences, contacts or broadcasts endpoints.

The API's [compatibility notes](https://ownsend.dev/api/#compat) list the rest.

## Emails

```ts
// Send. Attachment content may be base64 or bytes; path is an https URL Ownsend fetches.
await ownsend.emails.send({
  from: "Shop <noreply@mail.example.com>",
  to: ["ann@example.org"],
  cc: "bo@example.org",
  replyTo: "support@example.com",
  subject: "Your invoice",
  text: "Attached.",
  headers: { "X-Order": "4821" },
  tags: [{ name: "order", value: "4821" }],
  attachments: [
    { filename: "invoice.pdf", content: pdfBytes, contentType: "application/pdf" },
    { filename: "logo.png", path: "https://cdn.example.com/logo.png", contentId: "logo" },
  ],
});

// A published template, by id or alias.
await ownsend.emails.send({ to: "ann@example.org", template: { id: "order-confirmation", variables: { PRODUCT: "Desk lamp", PRICE: 49 } } });

// Read one email, with per-recipient status in data.ownsend.recipients.
const { data: email } = await ownsend.emails.get("em_…");

// Scheduled sends: ISO 8601, a Date, or words ("in 10 min", "tomorrow at 9am ET"), up to 30 days ahead.
const { data: later } = await ownsend.emails.send({ from, to, subject, text, scheduledAt: "tomorrow at 9am ET" });
await ownsend.emails.update({ id: later!.id, scheduledAt: "in 2 hours" });
await ownsend.emails.cancel(later!.id);
```

A send answers `{ id, message_id }` (`{ id }` alone for a scheduled send). Two special cases:

- `status: "unknown"` (HTTP 202): Cloudflare's answer was missing or unreadable (no answer within 15 seconds, a Cloudflare error, a broken response). The outcome settles later, by webhook and in `emails.get`. Do not resend without the same idempotency key.
- `replayed: true`: the same idempotency key was sent before, and this is Ownsend's answer for that first request; nothing was sent again. A first answer of `status: "unknown"` is replayed as the email's state now, so the replay may be a 200 or an error.

## Batch

```ts
const { data, error } = await ownsend.batch.send([
  { from: "Shop <noreply@mail.example.com>", to: "ann@example.org", subject: "Receipt", text: "Thanks" },
  { from: "Shop <noreply@mail.example.com>", to: "bo@example.org", subject: "Receipt", text: "Thanks" },
], { validation: "permissive", idempotencyKey: "receipts-2026-12-13" });

// data.data: ids of the emails sent, in request order. data.errors: [{ index, message }] for the refused ones.
```

Up to 100 emails, without attachments. `strict` (the default) refuses the whole batch if any email is invalid.

## Errors

```ts
const { error } = await ownsend.emails.send(email);
if (error) {
  switch (error.name) {
    case "rate_limit_exceeded":     // error.retryAfter is in seconds
    case "provider_quota_exceeded":
      break;
    case "forbidden_sender":        // the from domain is not granted to this app
      break;
  }
  console.error(error.statusCode, error.name, error.message, error.requestId);
}
```

`error.name` is one of the API's names (exported as `ErrorNames`), or `application_error` when the answer was not Ownsend's (a wrong base URL, a proxy), or `network_error` when no answer came back. Quote `requestId` when reporting a problem.

## Idempotency and retries

The SDK does not retry on its own, because resending an email without an idempotency key could deliver it twice. Pass `idempotencyKey` (1 to 256 characters, remembered for 24 hours) and retry yourself on `network_error`, a 429 (after `retryAfter`) or a 5xx: a retry of a request Ownsend already took is answered with `replayed: true` and sends nothing again.

## Inbound

```ts
const { data: page } = await ownsend.inbound.list({ limit: 20 });   // newest first
const { data: msg } = await ownsend.inbound.get("in_…");             // the whole parsed message
const { data: eml } = await ownsend.inbound.raw("in_…");             // bytes of the original message
const { data: file } = await ownsend.inbound.attachment("in_…", 0);  // { bytes, contentType, filename }

// Polling without a webhook. Keep the cursor between runs.
const poll = ownsend.inbound.poll(savedCursor ?? "ic_0");
for await (const summary of poll) await handle(summary);
savedCursor = poll.cursor();
```

The cursor moves past a message when the loop asks for the next one. A message whose handling threw, or after which you `break`, comes again on the next run: at least once, never skipped. Make `handle` safe to repeat (dedupe on the message id).

## Webhooks

Ownsend signs each delivery with `Ownsend-Signature`. Verify it against the raw body, before parsing. (The header has this name since Ownsend 0.1.36; before, it was `Courier-Signature`.)

```ts
// Express, with express.raw({ type: "application/json" }) on this route
app.post("/webhooks/ownsend", async (req, res) => {
  try {
    const event = await ownsend.webhooks.verify({
      payload: req.body,                       // Buffer or string: the raw body
      signature: req.get("Ownsend-Signature"),
      secret: process.env.OWNSEND_WEBHOOK_SECRET!, // whsec_…
    });
    if (event.type === "email.bounced") { /* event.data.recipient.address … */ }
    res.sendStatus(200);
  } catch {
    res.sendStatus(400);
  }
});
```

In a Worker or any fetch-style handler, pass `await request.text()` as the payload. During a secret rotation both secrets work: pass `secret: [oldSecret, newSecret]`. The default timestamp tolerance is 300 seconds (`tolerance` to change it). Dedupe email and inbound events on `event.id`: retries carry the same id. Alert events (from the owner's alert webhook) have no id.

## Keys

`os_live_…` keys send for real; `os_test_…` (sandbox) keys go through every check and are recorded, but nothing is delivered and nothing is charged to the daily budget, which is what you want in CI. Keys created before Ownsend 0.1.35 start with `cr_live_` / `cr_test_` and keep working.

## License

MIT

## Releasing (maintainers)

Bump `version` in package.json and `VERSION` in src/index.ts, commit, then push a tag `v<version>`. The release workflow runs the tests, publishes to npm through trusted publishing (no token in the repository) and makes a GitHub release. Never `npm publish` by hand.
