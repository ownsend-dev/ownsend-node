/**
 * Ownsend SDK: transactional email on your own Cloudflare account.
 *
 * Ownsend is self-hosted, so there is no default base URL: pass your install's address (or set OWNSEND_BASE_URL).
 * Calls return `{ data, error }` as Resend's SDK does; they never throw for an API error.
 */

export const VERSION = "0.2.1";

// ---------------------------------------------------------------------------------------------------------------------
// Errors

export const ErrorNames = {
  missingApiKey: "missing_api_key",
  invalidApiKey: "invalid_api_key",
  invalidParameter: "invalid_parameter",
  invalidIdempotencyKey: "invalid_idempotency_key",
  appPaused: "app_paused",
  forbiddenSender: "forbidden_sender",
  recipientNotAllowed: "recipient_not_allowed",
  notFound: "not_found",
  invalidIdempotentRequest: "invalid_idempotent_request",
  concurrentIdempotentRequests: "concurrent_idempotent_requests",
  idempotentRequestRejected: "idempotent_request_rejected",
  validationError: "validation_error",
  allRecipientsSuppressed: "all_recipients_suppressed",
  dailyQuotaExceeded: "daily_quota_exceeded",
  rateLimitExceeded: "rate_limit_exceeded",
  providerQuotaExceeded: "provider_quota_exceeded",
  providerError: "provider_error",
  sendingDisabled: "sending_disabled",
  storageFull: "storage_full",
  internalError: "internal_error",
  /** The response was not Ownsend's JSON error (a proxy, a wrong base URL). */
  applicationError: "application_error",
  /** The request never got an answer: DNS, connection, TLS, timeout. */
  networkError: "network_error",
} as const;

export type ErrorName = (typeof ErrorNames)[keyof typeof ErrorNames] | (string & {});

export interface OwnsendError {
  /** HTTP status; null when no answer came back (network_error). */
  statusCode: number | null;
  /** Match on this. */
  name: ErrorName;
  /** For people. */
  message: string;
  /** X-Ownsend-Request-Id of the response: quote it when reporting a problem. */
  requestId?: string;
  /** Seconds, from Retry-After (rate limits). */
  retryAfter?: number;
  /** Extra detail some errors carry (for example which field failed). */
  details?: unknown;
}

export type Result<T> = { data: T; error: null } | { data: null; error: OwnsendError };

/** Thrown only for mistakes in the code calling the SDK (a missing key or base URL), never for an API answer. */
export class OwnsendConfigError extends Error {
  override name = "OwnsendConfigError";
}

// ---------------------------------------------------------------------------------------------------------------------
// Request types (snake_case on the wire; Resend-style camelCase accepted too)

export interface Attachment {
  filename: string;
  /** Base64 string, or bytes the SDK encodes. */
  content?: string | Uint8Array | ArrayBuffer;
  /** An https URL Ownsend fetches before sending. */
  path?: string;
  content_type?: string;
  contentType?: string;
  /** Makes the part inline (cid:). */
  content_id?: string;
  contentId?: string;
}

export interface Tag { name: string; value: string }

export interface TemplateRef {
  /** tpl_… or the template's alias. */
  id: string;
  variables?: Record<string, string | number>;
}

export interface SendEmailOptions {
  from?: string;
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  /** One address. */
  reply_to?: string | string[];
  replyTo?: string | string[];
  subject?: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  attachments?: Attachment[];
  tags?: Tag[];
  /** ISO 8601 or words ("in 10 min", "tomorrow at 9am ET"), at most 30 days ahead. A Date is sent as ISO 8601. */
  scheduled_at?: string | Date;
  scheduledAt?: string | Date;
  template?: TemplateRef;
}

export type BatchEmail = Omit<SendEmailOptions, "attachments">;

export interface RequestOptions {
  /** 1 to 256 characters; Ownsend remembers the outcome for 24 hours. Use it whenever you may retry. */
  idempotencyKey?: string;
  /** Abort the request (and treat it as network_error). */
  signal?: AbortSignal;
}

export interface BatchOptions extends RequestOptions {
  /** strict (default): one refusal refuses the batch. permissive: the valid emails are sent, the others listed in errors. */
  validation?: "strict" | "permissive";
}

// ---------------------------------------------------------------------------------------------------------------------
// Response types

export interface SendEmailResponse {
  id: string;
  /** RFC Message-ID Cloudflare gave the message (absent for a scheduled send, some replays, or status "unknown"). */
  message_id?: string;
  /** "unknown" (HTTP 202): Cloudflare's answer was missing or unreadable; the outcome settles later (webhooks, get). */
  status?: "unknown";
  /** True when Ownsend replayed a stored answer for the same Idempotency-Key. */
  replayed?: boolean;
}

export type RecipientStatus = "accepted" | "sent" | "deferred" | "delivered" | "bounced_soft" | "bounced_hard" | "complained" | "failed" | "rejected" | "suppressed" | "unknown";

export interface EmailRecipient {
  address: string;
  field: "to" | "cc" | "bcc";
  status: RecipientStatus | (string & {});
  terminal: boolean;
  stale: boolean;
  reason: string | null;
  last_event_at: string | null;
}

export interface Email {
  object: "email";
  id: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  reply_to: string[] | null;
  subject: string;
  html: string | null;
  text: string | null;
  created_at: string;
  last_event: "sent" | "delivery_delayed" | "delivered" | "bounced" | "complained" | "failed" | "unknown" | "scheduled" | "canceled" | null | (string & {});
  scheduled_at: string | null;
  sandbox?: boolean;
  ownsend: {
    status: string;
    cf_message_id: string | null;
    rfc_message_id: string | null;
    reason: string | null;
    recipients: EmailRecipient[];
  };
  [extra: string]: unknown;
}

export interface EmailRef { object: "email"; id: string }

export interface BatchResponse {
  data: { id: string }[];
  /** Permissive mode (always present there, possibly empty): the refused emails, by index in the request. */
  errors?: { index: number; message: string }[];
}

export interface Address { name: string | null; address: string }

export interface InboundSummary {
  object: "inbound";
  id: string;
  cursor: string;
  received_at: string;
  state: string;
  domain: string;
  envelope: { from: string; to: string };
  from: string | null;
  subject: string | null;
  size_bytes: number;
  attachments: number;
  expires_at: string | null;
  [extra: string]: unknown;
}

export interface InboundList {
  object: "list";
  has_more: boolean;
  next_before?: string | null;
  next_after?: string | null;
  data: InboundSummary[];
}

export interface InboundAttachment {
  n: number;
  filename: string;
  content_type: string;
  size: number;
  content_id: string | null;
  related: boolean;
  url: string | null;
}

export interface AuthResult { spf: string; dkim: string; dmarc: string; details?: unknown }

/** The parsed message's fields, shared by GET /inbound/{id} and the inbound.received webhook. */
export interface InboundFields {
  object: "inbound";
  id: string;
  domain: string;
  received_at: string;
  state: string;
  envelope: { from: string; to: string };
  from: string | null;
  from_addr: Address | null;
  reply_to: Address[];
  to: string[];
  to_addrs: Address[];
  cc: string[];
  cc_addrs: Address[];
  subject: string | null;
  message_id: string | null;
  date: string | null;
  size_bytes: number;
  auth: AuthResult;
  rule: { id: string; name: string | null } | null;
  parsed: boolean;
  note: string | null;
  text: string | null;
  html: string | null;
  headers: { name: string; value: string }[];
  headers_truncated: boolean;
  attachments: InboundAttachment[];
  /** Absolute URL; needs the API key. */
  raw_url: string | null;
  expires_at: string | null;
}

export interface InboundEmail extends InboundFields { [extra: string]: unknown }

export interface Download {
  bytes: Uint8Array;
  contentType: string;
  /** From Content-Disposition, when given. */
  filename: string | null;
}

export interface ListInboundOptions {
  /** 1 to 100, default 20. */
  limit?: number;
  /** Newest first, older than this cursor. */
  before?: string;
  /** Oldest first, just after this cursor. "ic_0" starts from the oldest message still stored. */
  after?: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Client

export interface OwnsendOptions {
  /** Your install's address, e.g. https://mail.example.com (with or without /api). Defaults to OWNSEND_BASE_URL. */
  baseUrl?: string;
  /** A fetch implementation (tests, older runtimes). Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Extra headers on every request. */
  headers?: Record<string, string>;
}

const env = (name: string): string | undefined => {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[name] || undefined;
};

/** https://host, https://host/, https://host/api, https://host/api/ → https://host/api. http only for localhost. */
export function normalizeBaseUrl(input: string): string {
  let u: URL;
  try { u = new URL(input.trim()); } catch { throw new OwnsendConfigError(`baseUrl is not a URL: ${input}`); }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]" || u.hostname.endsWith(".localhost");
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new OwnsendConfigError("baseUrl must be https (http is allowed for localhost only).");
  if (u.search || u.hash) throw new OwnsendConfigError("baseUrl must not have a query or fragment.");
  let path = u.pathname.replace(/\/+$/, "");
  if (path === "") path = "/api";
  return `${u.origin}${path}`;
}

export class Ownsend {
  readonly baseUrl: string;
  readonly emails: Emails;
  readonly batch: Batch;
  readonly inbound: Inbound;
  readonly webhooks: Webhooks;
  #key: string;
  #fetch: typeof fetch;
  #headers: Record<string, string>;

  constructor(apiKey?: string, options: OwnsendOptions = {}) {
    const key = apiKey ?? env("OWNSEND_API_KEY");
    if (!key) throw new OwnsendConfigError("Missing API key: pass it to new Ownsend(key, { baseUrl }) or set OWNSEND_API_KEY.");
    const base = options.baseUrl ?? env("OWNSEND_BASE_URL");
    if (!base) throw new OwnsendConfigError("Missing base URL: Ownsend is self-hosted, so pass your install's address as { baseUrl } or set OWNSEND_BASE_URL.");
    this.#key = key;
    this.baseUrl = normalizeBaseUrl(base);
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== "function") throw new OwnsendConfigError("No fetch available: pass { fetch }.");
    // Called as a plain function: the global fetch throws "Illegal invocation" in Workers and browsers when called as a
    // method of another object.
    this.#fetch = (input, init) => f(input, init);
    this.#headers = { ...(options.headers ?? {}) };
    this.emails = new Emails(this);
    this.batch = new Batch(this);
    this.inbound = new Inbound(this);
    this.webhooks = new Webhooks();
  }

  /** @internal */
  async request<T>(method: string, path: string, init: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal; binary?: boolean } = {}): Promise<Result<T> & { response?: Response }> {
    // Headers are case-insensitive: the caller's extra headers go first, then the SDK's own replace any of the same name.
    const headers = new Headers(this.#headers);
    for (const [k, v] of Object.entries(init.headers ?? {})) headers.set(k, v);
    headers.set("Authorization", `Bearer ${this.#key}`);
    headers.set("Accept", init.binary ? "*/*" : "application/json");
    // Browsers refuse to set User-Agent; it is informational only.
    if (typeof (globalThis as { window?: unknown }).window === "undefined") headers.set("User-Agent", `ownsend-node/${VERSION}`);
    let body: string | undefined;
    if (init.body !== undefined) { headers.set("Content-Type", "application/json"); body = JSON.stringify(init.body); }
    let res: Response;
    try {
      res = await this.#fetch(`${this.baseUrl}${path}`, { method, headers, body, signal: init.signal });
    } catch (e) {
      return { data: null, error: { statusCode: null, name: ErrorNames.networkError, message: e instanceof Error ? e.message : String(e) } };
    }
    const requestId = res.headers.get("X-Ownsend-Request-Id") ?? undefined;
    if (!res.ok) return { data: null, error: await decodeError(res, requestId), response: res };
    if (init.binary) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { data: { bytes, contentType: res.headers.get("Content-Type") ?? "application/octet-stream", filename: filenameOf(res.headers.get("Content-Disposition")) } as T, error: null, response: res };
    }
    const text = await res.text();
    try {
      return { data: (text ? JSON.parse(text) : null) as T, error: null, response: res };
    } catch {
      return { data: null, error: { statusCode: res.status, name: ErrorNames.applicationError, message: `Expected JSON from ${path}, got ${res.headers.get("Content-Type") ?? "no content type"}. Is the base URL your Ownsend install?`, requestId }, response: res };
    }
  }
}

async function decodeError(res: Response, requestId: string | undefined): Promise<OwnsendError> {
  const retry = res.headers.get("Retry-After");
  const retryAfter = retry !== null && /^\d+$/.test(retry.trim()) ? Number(retry.trim()) : undefined;
  const text = await res.text().catch(() => "");
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  const p = parsed as { name?: unknown; message?: unknown; statusCode?: unknown } | undefined;
  const err: OwnsendError = p && typeof p.name === "string"
    ? { statusCode: typeof p.statusCode === "number" ? p.statusCode : res.status, name: p.name, message: typeof p.message === "string" ? p.message : p.name, ...((p as { details?: unknown }).details !== undefined ? { details: (p as { details?: unknown }).details } : {}) }
    : { statusCode: res.status, name: ErrorNames.applicationError, message: `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}: the answer was not an Ownsend error. Is the base URL your Ownsend install?` };
  if (requestId) err.requestId = requestId;
  if (retryAfter !== undefined) err.retryAfter = retryAfter;
  return err;
}

function filenameOf(cd: string | null): string | null {
  if (!cd) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(cd);
  if (star?.[1]) { try { return decodeURIComponent(star[1].trim()); } catch { /* fall through */ } }
  const plain = /filename\s*=\s*"((?:[^"\\]|\\.)*)"|filename\s*=\s*([^;]+)/.exec(cd);
  return plain ? (plain[1] ?? plain[2] ?? "").replace(/\\(.)/g, "$1").trim() || null : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Wire conversion

function toBase64(b: Uint8Array): string {
  const B = (globalThis as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } }).Buffer;
  if (B) return B.from(b).toString("base64");
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

function wireAttachment(a: Attachment): Record<string, unknown> {
  // Unknown keys pass through, so the server names them instead of the SDK dropping them silently.
  const { content, contentType, contentId, content_type, content_id, ...rest } = a;
  const out: Record<string, unknown> = { ...rest };
  if (content !== undefined) out.content = typeof content === "string" ? content : toBase64(content instanceof Uint8Array ? content : new Uint8Array(content));
  const ct = content_type ?? contentType; if (ct !== undefined) out.content_type = ct;
  const cid = content_id ?? contentId; if (cid !== undefined) out.content_id = cid;
  return out;
}

const iso = (v: string | Date) => (v instanceof Date ? v.toISOString() : v);

/** @internal Resend-style input → Ownsend's wire format. Unknown keys pass through so the server can name them. */
export function wireEmail(e: SendEmailOptions | BatchEmail): Record<string, unknown> {
  const { replyTo, scheduledAt, reply_to, scheduled_at, attachments, ...rest } = e as SendEmailOptions;
  const out: Record<string, unknown> = { ...rest };
  const rt = reply_to ?? replyTo; if (rt !== undefined) out.reply_to = rt;
  const sa = scheduled_at ?? scheduledAt; if (sa !== undefined) out.scheduled_at = iso(sa);
  if (attachments !== undefined) out.attachments = attachments.map(wireAttachment);
  return out;
}

const idem = (o?: RequestOptions): Record<string, string> => (o?.idempotencyKey !== undefined ? { "Idempotency-Key": o.idempotencyKey } : {});
const seg = (s: string) => encodeURIComponent(s);

// ---------------------------------------------------------------------------------------------------------------------
// Resources

export class Emails {
  constructor(private readonly c: Ownsend) {}

  /** POST /emails. A 202 (Cloudflare did not answer in time) is data with status "unknown", not an error. */
  async send(email: SendEmailOptions, options: RequestOptions = {}): Promise<Result<SendEmailResponse>> {
    const r = await this.c.request<SendEmailResponse>("POST", "/emails", { body: wireEmail(email), headers: idem(options), signal: options.signal });
    if (r.error) return { data: null, error: r.error };
    const data = { ...r.data };
    if (r.response?.headers.get("Idempotent-Replayed") === "true") data.replayed = true;
    return { data, error: null };
  }

  /** Alias of send, as in Resend's SDK. */
  create(email: SendEmailOptions, options: RequestOptions = {}) { return this.send(email, options); }

  /** GET /emails/{id}. */
  async get(id: string): Promise<Result<Email>> { return strip(await this.c.request<Email>("GET", `/emails/${seg(id)}`)); }

  /** PATCH /emails/{id}: a scheduled email gets a new time ("now" sends it at once). */
  async update(params: { id: string; scheduledAt?: string | Date; scheduled_at?: string | Date }): Promise<Result<EmailRef>> {
    const at = params.scheduled_at ?? params.scheduledAt;
    if (at === undefined) throw new OwnsendConfigError("update needs scheduledAt.");
    return strip(await this.c.request<EmailRef>("PATCH", `/emails/${seg(params.id)}`, { body: { scheduled_at: iso(at) } }));
  }

  /** POST /emails/{id}/cancel: a scheduled email is not sent. */
  async cancel(id: string): Promise<Result<EmailRef>> { return strip(await this.c.request<EmailRef>("POST", `/emails/${seg(id)}/cancel`)); }
}

export class Batch {
  constructor(private readonly c: Ownsend) {}

  /** POST /emails/batch: 1 to 100 emails (no attachments), ids in request order. */
  async send(emails: BatchEmail[], options: BatchOptions = {}): Promise<Result<BatchResponse>> {
    const headers: Record<string, string> = { ...idem(options) };
    if (options.validation) headers["x-batch-validation"] = options.validation;
    return strip(await this.c.request<BatchResponse>("POST", "/emails/batch", { body: emails.map(wireEmail), headers, signal: options.signal }));
  }

  /** Alias of send, as in Resend's SDK. */
  create(emails: BatchEmail[], options: BatchOptions = {}) { return this.send(emails, options); }
}

export class Inbound {
  constructor(private readonly c: Ownsend) {}

  /** GET /inbound: newest first, or oldest first after a cursor. */
  async list(options: ListInboundOptions = {}): Promise<Result<InboundList>> {
    const q = new URLSearchParams();
    if (options.limit !== undefined) q.set("limit", String(options.limit));
    if (options.before !== undefined) q.set("before", options.before);
    if (options.after !== undefined) q.set("after", options.after);
    const qs = q.toString();
    return strip(await this.c.request<InboundList>("GET", `/inbound${qs ? `?${qs}` : ""}`));
  }

  /** GET /inbound/{id}: the whole parsed message. */
  async get(id: string): Promise<Result<InboundEmail>> { return strip(await this.c.request<InboundEmail>("GET", `/inbound/${seg(id)}`)); }

  /** GET /inbound/{id}/raw: the original message (message/rfc822). */
  async raw(id: string): Promise<Result<Download>> { return strip(await this.c.request<Download>("GET", `/inbound/${seg(id)}/raw`, { binary: true })); }

  /** GET /inbound/{id}/attachments/{n}, with the API key. */
  async attachment(id: string, n: number): Promise<Result<Download>> { return strip(await this.c.request<Download>("GET", `/inbound/${seg(id)}/attachments/${n}`, { binary: true })); }

  /**
   * Every message after `cursor`, oldest first, across pages: for pollers. Keep `cursor()` once the loop ends and pass it
   * next time. The cursor moves past a message when the loop asks for the next one, so a message whose handling threw or
   * after which you `break` comes again next time: at least once, never skipped. Throws OwnsendRequestError if a page
   * fails; the cursor then names the last message fully handled.
   *
   *   const poll = ownsend.inbound.poll(saved ?? "ic_0");
   *   for await (const msg of poll) handle(msg);
   *   saved = poll.cursor();
   */
  poll(cursor = "ic_0", options: { limit?: number } = {}): AsyncIterable<InboundSummary> & { cursor(): string } {
    let current = cursor;
    const self = this;
    return {
      cursor: () => current,
      async *[Symbol.asyncIterator]() {
        for (;;) {
          const r = await self.list({ after: current, limit: options.limit ?? 100 });
          if (r.error) throw new OwnsendRequestError(r.error);
          for (const item of r.data.data) { yield item; current = item.cursor; }
          if (r.data.next_after) current = r.data.next_after;
          if (!r.data.has_more || r.data.data.length === 0) return;
        }
      },
    };
  }
}

/** Thrown only by iterators (inbound.poll), which cannot return { error }. */
export class OwnsendRequestError extends Error {
  override name = "OwnsendRequestError";
  constructor(readonly error: OwnsendError) { super(`${error.name}: ${error.message}`); }
}

function strip<T>(r: Result<T> & { response?: Response }): Result<T> {
  return r.error ? { data: null, error: r.error } : { data: r.data, error: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Webhooks

export type EmailEventType = "email.sent" | "email.delivered" | "email.delivery_delayed" | "email.bounced" | "email.complained" | "email.failed" | "email.suppressed" | "email.unknown";

export interface EmailEvent {
  type: EmailEventType;
  id: string;
  created_at: string;
  api_version: string;
  data: {
    email: { id: string; message_id: string | null; from: string; to: string[]; subject: string; created_at: string; [extra: string]: unknown };
    recipient: { address: string; status: RecipientStatus | (string & {}); terminal: boolean; reason: string | null; at: string; [extra: string]: unknown };
    /** Set (and email/recipient omitted) when the payload was too large to deliver whole: GET /emails/{id} has it all. */
    truncated?: boolean;
  };
}

export interface InboundEvent {
  type: "inbound.received";
  id: string;
  created_at: string;
  api_version: string;
  data: { inbound: Omit<InboundFields, "object" | "state" | "raw_url" | "expires_at"> & { truncated: boolean; [extra: string]: unknown } };
}

export interface AlertEvent {
  type: "alert.opened" | "alert.resolved" | "alert.test";
  created_at: string;
  text: string;
  content: string;
  data: { id: string; kind: string; scope: string; state: string; opened_at: string; resolved_at: string | null; text: string; link: string; ownsend: string; [extra: string]: unknown };
}

export type WebhookEvent = EmailEvent | InboundEvent | AlertEvent;

export interface VerifyOptions {
  /** The raw request body, exactly as received (before JSON parsing). */
  payload: string | Uint8Array;
  /** The Ownsend-Signature header. */
  signature: string | null | undefined;
  /** The whsec_… secret, or several (e.g. during a rotation): any may match. */
  secret: string | string[];
  /** Seconds the timestamp may be away from now. Default 300. */
  tolerance?: number;
  /** Unix seconds; for tests. */
  now?: number;
}

export class WebhookVerificationError extends Error {
  override name = "WebhookVerificationError";
}

const te = new TextEncoder();

async function hmacHex(secret: string, data: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", te.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, data as BufferSource));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export class Webhooks {
  /**
   * Checks Ownsend-Signature (t=<unix>,v1=<hex>[,v1=<hex>]: HMAC-SHA256 of "<t>.<raw body>") and returns the parsed
   * event. Throws WebhookVerificationError when the signature is missing, malformed, too old or does not match.
   */
  async verify<E extends WebhookEvent = WebhookEvent>(o: VerifyOptions): Promise<E> {
    if (!o.signature) throw new WebhookVerificationError("Missing Ownsend-Signature header.");
    let t: string | undefined;
    const sigs: string[] = [];
    for (const part of o.signature.split(",")) {
      const i = part.indexOf("=");
      if (i <= 0) throw new WebhookVerificationError("Malformed Ownsend-Signature header.");
      const k = part.slice(0, i).trim(); const v = part.slice(i + 1).trim();
      if (k === "t") { if (t !== undefined) throw new WebhookVerificationError("Malformed Ownsend-Signature header."); t = v; }
      else if (k === "v1") sigs.push(v.toLowerCase());
    }
    if (t === undefined || !/^\d{1,12}$/.test(t)) throw new WebhookVerificationError("Ownsend-Signature has no valid timestamp.");
    if (sigs.length === 0) throw new WebhookVerificationError("Ownsend-Signature has no v1 signature.");
    const tolerance = o.tolerance ?? 300;
    const now = o.now ?? Math.floor(Date.now() / 1000);
    // A NaN or infinite value would make the freshness check pass for any timestamp.
    if (!Number.isFinite(tolerance) || tolerance < 0) throw new WebhookVerificationError("tolerance must be a finite number of seconds, 0 or more.");
    if (!Number.isFinite(now)) throw new WebhookVerificationError("now must be a finite Unix time in seconds.");
    if (Math.abs(now - Number(t)) > tolerance) throw new WebhookVerificationError("Ownsend-Signature timestamp is outside the tolerance.");
    const body = typeof o.payload === "string" ? te.encode(o.payload) : o.payload;
    const head = te.encode(`${t}.`);
    const signed = new Uint8Array(head.length + body.length);
    signed.set(head); signed.set(body, head.length);
    const secrets = Array.isArray(o.secret) ? o.secret : [o.secret];
    if (secrets.length === 0 || secrets.some((s) => !s)) throw new WebhookVerificationError("No webhook secret given.");
    let ok = false;
    for (const s of secrets) {
      const expected = await hmacHex(s, signed);
      for (const v of sigs) if (sameHex(v, expected)) ok = true;
    }
    if (!ok) throw new WebhookVerificationError("Ownsend-Signature does not match the payload.");
    const text = typeof o.payload === "string" ? o.payload : new TextDecoder().decode(o.payload);
    try { return JSON.parse(text) as E; } catch { throw new WebhookVerificationError("The payload is not JSON."); }
  }
}

export default Ownsend;
