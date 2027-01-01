import {
  captureRequestPrincipal,
  captureEmailCacheRevision,
  applyMailboxCachePolicy,
  isRequestPrincipalCurrent,
  type StoragePrincipal,
} from "./principal-storage";
/**
 * Single HTTP layer for every authenticated PressedMail plugin REST call.
 *
 * Responsibilities (the ONE place they live):
 *  - Attach the WordPress REST nonce (`X-WP-Nonce`) from `getRuntimeWpNonce()` at CALL
 *    time, on every verb: GET, POST(JSON), DELETE, and multipart/FormData alike.
 *  - Self-heal a stale nonce: a `rest_cookie_invalid_nonce` 403 mints a fresh nonce via
 *    admin-ajax (`lib/nonce.ts`, single-flight) and retries the request EXACTLY ONCE with
 *    the fresh value. A FormData body is re-sent on that retry; raw streams are not
 *    supported (a consumed `ReadableStream` body cannot be replayed).
 *  - Plain permalinks: the REST root is `index.php?rest_route=/` there, so a call site that
 *    appends `?query` by hand is rewritten to `&query` (`normalizeRestUrl`).
 *  - Classify failures visibly: a non-nonce 403 surfaces as `PermissionError`; a heal that
 *    is impossible (mint yields nothing, or the retry is still a nonce 403 → the login
 *    cookie is gone) surfaces as `SessionExpiredError`. Neither is ever swallowed.
 *  - Timeout + relative-URL fallback (absorbed from the three former private
 *    `fetchWithFallback` copies in sync/folder/inbox services): each request is bounded by
 *    a 20s timeout. GET/HEAD network failures against an absolute URL retry once against
 *    the relative path. Mutations never replay after an ambiguous network failure.
 *
 * There is intentionally NO `window.fetch` monkey-patch. Healing is explicit here so it is
 * testable, applies uniformly to every verb, and never double-wraps.
 */

import { __, sprintf } from "@wordpress/i18n";

import {
  getPluginRestBase,
  getRuntimeWpNonce,
  normalizeRestUrl,
} from "@/lib/runtime-config";
import { refreshRestNonce } from "@/lib/nonce";
import {
  credentialsRequiredFallbackMessage,
  dispatchCredentialsRequired,
  type CredentialsRequiredDetail,
} from "@/lib/credentials-required-events";

// Re-exported so callers keep a single import surface for client-level events
// (mirrors MAILBOX_LOCKED_EVENT below). The constant itself lives in the
// dependency-free events module.
export { CREDENTIALS_REQUIRED_EVENT } from "@/lib/credentials-required-events";
export type { CredentialsRequiredDetail } from "@/lib/credentials-required-events";

/**
 * Default per-request timeout. Shared hosts queue plain admin reads behind the
 * SPA's boot burst: the Pro test ring took over 20 s to answer four settings
 * reads while idle-ish, and the old 20 s limit aborted them client-side into
 * "could not be loaded" cards that a Retry then fixed (PM48). Cloudflare cuts
 * an origin at 100 s, so 60 s still returns the plugin's own error first.
 */
export const REQUEST_TIMEOUT_MS = 60_000;

/**
 * How long after this script starts a prepared answer may still be used. The
 * app asks its opening reads as it mounts; the time is for slow devices that
 * mount late. It is well under REQUEST_TIMEOUT_MS, so a prepared answer is
 * never older than one a busy server could have sent.
 */
const PREPARED_WINDOW_MS = 15_000;
// Not the wall clock, which can be set back while the page is open.
const preparedUntil = performance.now() + PREPARED_WINDOW_MS;

/** Seconds since the page, and the answers printed in it, came in. */
function pageAge(): number {
  const [page] = performance.getEntriesByType?.("navigation") ?? [];
  const now = performance.now();
  // No end yet: the page is still coming in.
  const arrived = (page as PerformanceNavigationTiming)?.responseEnd || now;
  return Math.max(0, (now - arrived) / 1000);
}

/**
 * The POSTs the app sends by itself at every opening: the sync steps and the
 * status checks. Any other write makes the prepared answers old the moment it
 * is sent, these only once they are done: dropping the answers earlier would
 * send every opening read after all.
 */
const OPENING_WRITES =
  /\/(?:sync\/(?:bootstrap|advance|process-queue)|status)$/;

function dropPrepared(): void {
  if (window.pressedmailPrepared) window.pressedmailPrepared = undefined;
}

/**
 * The answer PHP printed with the page for this read (get_prepared_answers() in
 * Assets/Admin.php), or null to ask the server. Each is good for one read: who
 * asks again wants to know what changed. A URL with parameters matches none.
 */
function takePrepared(url: string, init: RequestInit): Response | null {
  const answers = window.pressedmailPrepared;
  if (!answers) return null;
  // The email storage setting can change in another tab, preferences with it.
  if (performance.now() > preparedUntil || captureEmailCacheRevision() !== 0) {
    dropPrepared();
    return null;
  }
  const base = getPluginRestBase();
  const route = url.startsWith(base) ? url.slice(base.length) : "";
  const answer = answers[route];
  if (answer === undefined || init.signal?.aborted) return null;
  delete answers[route];
  return new Response(JSON.stringify(answer), {
    // The standard header for an answer that waited: what it says about the
    // time of day is this much behind.
    headers: { "Content-Type": "application/json", Age: String(pageAge()) },
  });
}

/** WP REST error code returned when the nonce is stale/expired. */
const INVALID_NONCE_CODE = "rest_cookie_invalid_nonce";

// ============== Typed errors ==============

/**
 * A request was rejected for lack of permission (a non-nonce 403). Distinct from a stale
 * nonce, retrying will not help; the UI should surface it rather than spin.
 */
export class PermissionError extends Error {
  readonly status = 403;
  readonly code?: string;
  /** Structured payload from the REST error, when the endpoint sends one. */
  readonly details?: unknown;

  constructor(
    message = __("You do not have permission to do that.", "pressedmail"),
    code?: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "PermissionError";
    this.code = code;
    this.details = details;
  }
}

/**
 * The session (login cookie) is gone: a stale-nonce heal was impossible, admin-ajax minted
 * nothing, or the retry was still a nonce 403. The UI must show a "session expired" banner
 * and prompt a reload/re-login; it is never swallowed.
 */
export class SessionExpiredError extends Error {
  readonly status = 401;

  constructor(
    message = __(
      "Your session has expired. Reload the page to sign in again.",
      "pressedmail",
    ),
  ) {
    super(message);
    this.name = "SessionExpiredError";
  }
}

const responsePrincipals = new WeakMap<Response, StoragePrincipal>();

function assertCurrentPrincipal(
  principal: StoragePrincipal | null,
): asserts principal is StoragePrincipal {
  if (!isRequestPrincipalCurrent(principal)) throw new SessionExpiredError();
}

function assertResponsePrincipal(response: Response): void {
  assertCurrentPrincipal(responsePrincipals.get(response) ?? null);
}

/**
 * Headers may arrive before a user switch while the private body is still downloading.
 * Keep the native Response and fence every whole-body reader, including cloned readers.
 * Raw `body` streams are intentionally outside this contract: no API caller consumes
 * them. A future streaming caller must fence each chunk before exposing or storing it.
 */
function fenceResponse(
  response: Response,
  principal: StoragePrincipal,
  cacheRevision: number | null = null,
): Response {
  const checkCache = () => {
    if (cacheRevision !== null && cacheRevision !== captureEmailCacheRevision())
      throw new Error(
        __("Email storage changed. Reload the mailbox.", "pressedmail"),
      );
  };
  checkCache();
  assertCurrentPrincipal(principal);
  if (responsePrincipals.has(response)) {
    if (responsePrincipals.get(response) !== principal) {
      throw new SessionExpiredError();
    }
    return response;
  }
  try {
    if (!(response instanceof Response) || !Object.isExtensible(response)) {
      throw new TypeError("A native, extensible Response is required.");
    }
    // The native getter rejects objects that only imitate the Response prototype.
    const bodyUsed = Object.getOwnPropertyDescriptor(
      Response.prototype,
      "bodyUsed",
    )?.get;
    if (!bodyUsed)
      throw new TypeError("Response body verification is unavailable.");
    Reflect.apply(bodyUsed, response, []);
    const descriptors: PropertyDescriptorMap = {};
    const readText = Response.prototype.text;
    for (const name of [
      "json",
      "text",
      "blob",
      "arrayBuffer",
      "formData",
      "bytes",
    ]) {
      const reader = Reflect.get(Response.prototype, name);
      if (name === "bytes" && typeof reader === "undefined") continue;
      if (typeof reader !== "function")
        throw new TypeError("Response reader is unavailable.");
      descriptors[name] = {
        value: async function (this: Response, ...args: unknown[]) {
          checkCache();
          assertCurrentPrincipal(principal);
          if (this !== response) throw new TypeError("Illegal invocation");
          try {
            // JSON is read as text so a 2xx body with notices in front of
            // it can still be parsed (parseJsonBody).
            const result: unknown =
              name === "json"
                ? parseJsonBody(
                    (await Reflect.apply(readText, this, [])) as string,
                    this.ok,
                  )
                : await Reflect.apply(reader, this, args);
            checkCache();
            assertCurrentPrincipal(principal);
            if (name === "json") applyMailboxCachePolicy(result);
            return result;
          } catch (error) {
            // A revoked body must not become a parser error or an empty error DTO.
            checkCache();
            assertCurrentPrincipal(principal);
            throw error;
          }
        },
      };
    }
    const clone = Response.prototype.clone;
    descriptors.clone = {
      value: function (this: Response) {
        assertCurrentPrincipal(principal);
        if (this !== response) throw new TypeError("Illegal invocation");
        checkCache();
        return fenceResponse(
          Reflect.apply(clone, this, []),
          principal,
          cacheRevision,
        );
      },
    };
    Object.defineProperties(response, descriptors);
    responsePrincipals.set(response, principal);
    return response;
  } catch (error) {
    if (error instanceof SessionExpiredError) throw error;
    // Unsupported/frozen response implementations cannot bypass the body fence.
    throw new SessionExpiredError(
      __(
        "The response could not be verified. Reload the page before trying again.",
        "pressedmail",
      ),
    );
  }
}

/**
 * Parse a JSON body. On a 2xx reply, text printed before the JSON (PHP notices
 * on a `display_errors` host) is skipped, so a write the server completed is
 * not read as a failure. Error replies stay strict.
 */
function parseJsonBody(text: string, skipLeadingJunk: boolean): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!skipLeadingJunk) throw error;
    // A notice can hold a bracket of its own, so try a few starts in order.
    // The real body is the first one that parses through to the end.
    let start = text.search(/[[{]/);
    for (let tries = 0; start !== -1 && tries < 20; tries++) {
      if (start > 0) {
        try {
          return JSON.parse(text.slice(start));
        } catch {
          // Not the body yet.
        }
      }
      const next = text.slice(start + 1).search(/[[{]/);
      start = next === -1 ? -1 : start + 1 + next;
    }
    throw error;
  }
}

function ignoreMalformedJson(error: unknown): null {
  if (error instanceof SessionExpiredError) throw error;
  return null;
}

/**
 * The mailbox is locked by the user's PressedMail Lock passphrase (HTTP 423 with code
 * `pressedmail_mailbox_locked`). NOT a session/auth failure: the LockGate handles it by
 * showing the unlock screen; data fetches should stop quietly, not surface error banners.
 */
export class MailboxLockedError extends Error {
  readonly status = 423;

  constructor(
    message = __(
      "PressedMail is locked. Enter your passphrase to continue.",
      "pressedmail",
    ),
  ) {
    super(message);
    this.name = "MailboxLockedError";
  }
}

/**
 * Window event dispatched whenever any plugin REST call answers 423. The mailbox-lock store
 * (`lib/mailbox-lock.ts`) listens and flips the LockGate without a reload. An event,
 * rather than a direct import, keeps this module free of a store→client import cycle.
 */
export const MAILBOX_LOCKED_EVENT = "pressedmail:mailbox-locked";

/** WP REST error code carried by the 423 lock response. */
const MAILBOX_LOCKED_CODE = "pressedmail_mailbox_locked";

async function isMailboxLocked423(response: Response): Promise<boolean> {
  if (response.status !== 423) {
    return false;
  }
  try {
    const body = (await response.clone().json()) as { code?: unknown } | null;
    return body?.code === MAILBOX_LOCKED_CODE;
  } catch (error) {
    ignoreMalformedJson(error);
    return false;
  }
}

function announceMailboxLocked(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(MAILBOX_LOCKED_EVENT));
  }
}

/** DTO error code carried by the 409 credentials conflict. */
const CREDENTIALS_REQUIRED_CODE = "CREDENTIALS_REQUIRED";

async function readCredentialsRequired409(
  response: Response,
): Promise<CredentialsRequiredDetail | null> {
  if (response.status !== 409) {
    return null;
  }
  try {
    const body = (await response.clone().json()) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return null;
    }
    const fields = normalizeErrorFields(body);
    if (fields.code !== CREDENTIALS_REQUIRED_CODE) {
      return null;
    }
    const details =
      typeof fields.details === "object" && fields.details !== null
        ? (fields.details as Record<string, unknown>)
        : {};
    const accountId = Number(details.account_id);
    return {
      accountId:
        Number.isInteger(accountId) && accountId > 0 ? accountId : null,
      message:
        typeof fields.message === "string" && fields.message !== ""
          ? fields.message
          : credentialsRequiredFallbackMessage(),
    };
  } catch (error) {
    ignoreMalformedJson(error);
    return null;
  }
}

// ============== API envelope types (formerly context/BaseApi) ==============

// Matches the legacy
// BaseApi envelope contract; callers narrow `data` themselves.
export interface ApiResponse<T = any> {
  status: number | string;
  message?: string;
  data?: T;
  type?: string;
  [key: string]: unknown;
}

export interface ApiErrorResponse {
  status: number | string;
  message?: unknown;
  code?: unknown;
  details?: unknown;
  data?: unknown;
  type?: string;
}

// ============== Network / timeout helpers ==============

/** True for a fetch abort (timeout or caller-cancelled). */
export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * Request exceeded its per-call timeout budget.
 *
 * `message` is what the user reads, so it says what happened and what to do
 * about it. The endpoint and the budget live on `details` for the console and
 * for diagnostics: a REST URL in a toast tells a person nothing they can act
 * on, and it is not translatable.
 */
export class RequestTimeoutError extends Error {
  /** Endpoint and budget. Diagnostics only, never displayed. */
  readonly details: string;
  readonly url: string;
  readonly timeoutMs: number;

  constructor(url: string, timeoutMs: number) {
    super(
      __(
        "This is taking longer than expected, so PressedMail stopped waiting. Your site may be busy. Try again in a moment.",
        "pressedmail",
      ),
    );
    this.name = "RequestTimeoutError";
    this.details = `Request timed out after ${Math.ceil(timeoutMs / 1000)}s for ${url}.`;
    this.url = url;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * The browser could not complete the request at all: offline, DNS, TLS, a
 * blocked origin. Carries the same split as the timeout error, a readable
 * message plus `details` for diagnostics.
 *
 * It is a class rather than a plain Error because `isNetworkFetchError` used to
 * recognise these by sniffing the message for "failed to fetch", and callers
 * (inbox and folder services, FeaturesContext) branch on that to decide whether
 * to retry or to show an offline state. A translated message has no English
 * substring to sniff, so the type carries the classification instead.
 */
export class NetworkUnavailableError extends Error {
  /** URL and underlying reason. Diagnostics only, never displayed. */
  readonly details: string;

  constructor(details: string) {
    super(
      __(
        "PressedMail could not reach this site. Check your connection, then try again.",
        "pressedmail",
      ),
    );
    this.name = "NetworkUnavailableError";
    this.details = details;
  }
}

/** True when an error is a {@link RequestTimeoutError} thrown by {@link apiFetch}. */
export function isRequestTimeoutError(
  error: unknown,
): error is RequestTimeoutError {
  return error instanceof RequestTimeoutError;
}

/** True for a network-level fetch failure (TypeError / "Failed to fetch" / load failed). */
export function isNetworkFetchError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  if (error instanceof NetworkUnavailableError) return true;
  if (error instanceof TypeError) return true;
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return (
      message.includes("failed to fetch") ||
      message.includes("networkerror") ||
      message.includes("load failed")
    );
  }
  return false;
}

function toRelativeUrl(url: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed = new URL(url, window.location.origin);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function buildNetworkFetchError(
  error: unknown,
  url: string,
  fallbackUrl?: string | null,
): Error {
  const reason =
    error instanceof Error && error.message ? error.message : "Failed to fetch";
  const fallbackContext =
    fallbackUrl && fallbackUrl !== url
      ? ` (fallback attempted: ${fallbackUrl})`
      : "";

  return new NetworkUnavailableError(
    `Network request failed for ${url}${fallbackContext}. ${reason}.`,
  );
}

function coerceUrl(input: string | URL): string {
  return typeof input === "string" ? input : input.href;
}

/**
 * Read `code`, `message` and `details` from a REST error body.
 *
 * WP_Error responses put the useful payload under `data` rather than at the
 * top level, and which shape you get depends on whether the endpoint threw a
 * WP_Error or returned a DTO. Reading only the top level silently dropped the
 * error code for half the endpoints, which is how a credentials-required
 * conflict became an unlabelled generic failure in the UI.
 */
function normalizeErrorFields(body: Record<string, unknown>): {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  /** The WP_Error `data` object, when there is one: its `status`, `fields` and `messages`. */
  data?: Record<string, unknown>;
} {
  const nestedData =
    typeof body.data === "object" &&
    body.data !== null &&
    !Array.isArray(body.data)
      ? (body.data as Record<string, unknown>)
      : {};

  return {
    code: body.code ?? nestedData.code,
    message: body.message ?? nestedData.message,
    details: body.details ?? nestedData.details,
    data: Object.keys(nestedData).length > 0 ? nestedData : undefined,
  };
}

/**
 * Merge the caller's init with the runtime nonce (read fresh, per call) and same-origin
 * credentials. The nonce is always the current runtime value so a mid-flight heal is picked
 * up on retry. Header shape is preserved (a plain-object stays a plain object, a `Headers`
 * stays `Headers`) so callers, and their tests, see the same headers they passed plus the
 * nonce, without key-casing surprises from a forced `Headers` round-trip.
 *
 * Every request also asks for JSON unless the caller named its own `Accept`. WordPress
 * turns `display_errors` off only for a request it recognises as JSON, and a multipart
 * post or a header-less GET is not one without it.
 */
const JSON_ACCEPT = "application/json";

function withNonce(init: RequestInit): RequestInit {
  const nonce = getRuntimeWpNonce();
  const existing = init.headers;

  let headers: HeadersInit;
  if (existing instanceof Headers) {
    const merged = new Headers(existing);
    if (!merged.has("Accept")) merged.set("Accept", JSON_ACCEPT);
    merged.set("X-WP-Nonce", nonce);
    headers = merged;
  } else if (Array.isArray(existing)) {
    const hasAccept = existing.some(([key]) => key.toLowerCase() === "accept");
    headers = [
      ...(hasAccept ? [] : [["Accept", JSON_ACCEPT] as [string, string]]),
      ...existing.filter(([key]) => key.toLowerCase() !== "x-wp-nonce"),
      ["X-WP-Nonce", nonce],
    ];
  } else {
    const given = existing as Record<string, string> | undefined;
    const hasAccept = Object.keys(given ?? {}).some(
      (key) => key.toLowerCase() === "accept",
    );
    headers = {
      ...(hasAccept ? null : { Accept: JSON_ACCEPT }),
      ...given,
      "X-WP-Nonce": nonce,
    };
  }

  return { credentials: "same-origin", ...init, headers };
}

/**
 * Perform one fetch with a timeout and a GET/HEAD relative-URL fallback on network errors.
 * Does NOT inject the nonce or heal, callers pass an already-prepared init.
 */
async function fetchWithFallback(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const fetchWithTimeout = async (targetUrl: string): Promise<Response> => {
    if (timeoutMs <= 0) {
      return fetch(targetUrl, init);
    }
    const sourceSignal = init.signal;
    const timeoutController = new AbortController();
    let timedOut = false;
    const timeoutId = globalThis.setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, timeoutMs);

    const onSourceAbort = () => timeoutController.abort();
    if (sourceSignal) {
      if (sourceSignal.aborted) {
        timeoutController.abort();
      } else {
        sourceSignal.addEventListener("abort", onSourceAbort, { once: true });
      }
    }

    try {
      return await fetch(targetUrl, {
        ...init,
        signal: timeoutController.signal,
      });
    } catch (error) {
      if (timedOut && isAbortError(error)) {
        throw new RequestTimeoutError(targetUrl, timeoutMs);
      }
      throw error;
    } finally {
      globalThis.clearTimeout(timeoutId);
      if (sourceSignal) {
        sourceSignal.removeEventListener("abort", onSourceAbort);
      }
    }
  };

  try {
    return await fetchWithTimeout(url);
  } catch (error) {
    if (error instanceof RequestTimeoutError) {
      throw error;
    }
    if (!isNetworkFetchError(error)) {
      throw error;
    }

    // The server may have committed a write before the connection failed.
    // Only reads can recover by issuing the same request to a relative URL.
    const method = (init.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      throw buildNetworkFetchError(error, url);
    }

    const fallbackUrl = toRelativeUrl(url);
    if (!fallbackUrl || fallbackUrl === url) {
      throw buildNetworkFetchError(error, url, fallbackUrl);
    }

    try {
      return await fetchWithTimeout(fallbackUrl);
    } catch (fallbackError) {
      if (!isNetworkFetchError(fallbackError)) {
        throw fallbackError;
      }
      throw buildNetworkFetchError(fallbackError, url, fallbackUrl);
    }
  }
}

/** The error code of a 403, or null for any other status or an unreadable body. */
async function read403Code(response: Response): Promise<string | null> {
  if (response.status !== 403) {
    return null;
  }
  try {
    const body = (await response.clone().json()) as Record<
      string,
      unknown
    > | null;
    const code = body ? normalizeErrorFields(body).code : undefined;
    return typeof code === "string" ? code : null;
  } catch (error) {
    ignoreMalformedJson(error);
    return null;
  }
}

/**
 * Window event dispatched for every non-nonce 403 that carries an error code,
 * with `detail: { code }`. Features that can lose access mid-session listen for
 * their own code instead of every caller checking it.
 */
export const PERMISSION_DENIED_EVENT = "pressedmail:permission-denied";

function announcePermissionDenied(code: string | null): void {
  if (code && code !== INVALID_NONCE_CODE && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(PERMISSION_DENIED_EVENT, { detail: { code } }),
    );
  }
}

/**
 * A 401 that says the login cookie is gone. Nothing stored is dropped here: the
 * unsent draft is still this user's, and WordPress offers its own sign-in
 * prompt over the page. A different user signing in is caught by the principal
 * checks, which do purge.
 */
async function rejectConfirmedLogout(response: Response): Promise<void> {
  if (response.status !== 401) return;
  const body = await response.clone().json().catch(ignoreMalformedJson);
  assertResponsePrincipal(response);
  const code = body && normalizeErrorFields(body).code;
  if (
    code === "rest_not_logged_in" ||
    code === "not_logged_in" ||
    code === "rest_forbidden"
  ) {
    throw new SessionExpiredError();
  }
}

export interface ApiFetchOptions {
  /** Per-request timeout in ms. `0` disables the timeout (e.g. streaming responses). */
  timeoutMs?: number;
  /** Set false to skip stale-nonce self-heal (rarely needed). */
  heal?: boolean;
}

/**
 * Core fetch: attaches the nonce, applies timeout + relative-URL fallback, and self-heals a
 * stale nonce exactly once. Returns the `Response` for every non-heal status (including a
 * non-nonce 403, callers decide how to treat it). Throws `SessionExpiredError` when a
 * stale-nonce heal is impossible or the captured principal changes. Native whole-body
 * readers and clones remain bound to that principal through body completion.
 */
export async function apiFetch(
  input: string | URL,
  init: RequestInit = {},
  opts: ApiFetchOptions = {},
): Promise<Response> {
  const principal = captureRequestPrincipal();
  assertCurrentPrincipal(principal);
  const url = normalizeRestUrl(coerceUrl(input));
  const method = (init.method ?? "GET").toUpperCase();
  const reads = ["GET", "HEAD"].includes(method);
  const cacheRevision =
    !reads ||
    /\/user\/preferences(?:[/?]|$)|\/performance\/clear-body-cache/.test(url)
      ? null
      : captureEmailCacheRevision();
  const { timeoutMs = REQUEST_TIMEOUT_MS, heal = true } = opts;

  if (!reads && !OPENING_WRITES.test(url)) dropPrepared();
  const response = fenceResponse(
    (method === "GET" ? takePrepared(url, init) : null) ??
      (await fetchWithFallback(url, withNonce(init), timeoutMs).finally(
        reads ? undefined : dropPrepared,
      )),
    principal,
    cacheRevision,
  );

  await rejectConfirmedLogout(response);
  assertCurrentPrincipal(principal);

  const mailboxLocked = await isMailboxLocked423(response);
  assertCurrentPrincipal(principal);
  if (mailboxLocked) {
    // Mailbox lock engaged mid-session (inactivity expiry, lock-all from
    // another browser). Announce so the LockGate flips; return the response
    // so callers' normal error paths still run.
    announceMailboxLocked();
    assertCurrentPrincipal(principal);
    return response;
  }

  const credentialsRequired = await readCredentialsRequired409(response);
  assertCurrentPrincipal(principal);
  if (credentialsRequired) {
    // The account has no usable stored secret; a retry cannot succeed until
    // the user re-enters it. Announce so the connection banner surfaces the
    // reconnect prompt; return the response so callers' error paths still run.
    dispatchCredentialsRequired(credentialsRequired);
    assertCurrentPrincipal(principal);
    return response;
  }

  const deniedCode = await read403Code(response);
  assertCurrentPrincipal(principal);
  if (!heal || deniedCode !== INVALID_NONCE_CODE) {
    announcePermissionDenied(deniedCode);
    return response;
  }

  // Stale nonce → mint a fresh one (single-flight) and retry once.
  const fresh = await refreshRestNonce();
  if (!fresh || !isRequestPrincipalCurrent(principal)) {
    throw new SessionExpiredError();
  }

  const retried = fenceResponse(
    await fetchWithFallback(url, withNonce(init), timeoutMs),
    principal,
    cacheRevision,
  );
  await rejectConfirmedLogout(retried);
  assertCurrentPrincipal(principal);
  const retryCode = await read403Code(retried);
  assertCurrentPrincipal(principal);
  if (retryCode === INVALID_NONCE_CODE) {
    // Fresh nonce still rejected → the login cookie itself is gone.
    throw new SessionExpiredError();
  }
  announcePermissionDenied(retryCode);
  return retried;
}

/**
 * Read a JSON reply. A body that is not JSON (a PHP fatal, another plugin's
 * block page, a redirect to HTML) becomes `{ message }` naming the status and
 * the page's own text, so the administrator can tell which it was instead of
 * reading "something went wrong".
 */
export async function readJsonOrDescribe<T extends object>(
  response: Response,
): Promise<Partial<T> & { message?: string }> {
  const text = await response.text();
  try {
    return parseJsonBody(text, response.ok) as Partial<T>;
  } catch {
    // Parsed inert: DOMParser runs no scripts and loads nothing.
    const page = new DOMParser().parseFromString(text, "text/html");
    page.querySelectorAll("script, style").forEach((node) => node.remove());
    const excerpt = (page.body?.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240);
    return {
      message: sprintf(
        /* translators: 1: HTTP status code, 2: the start of the page the site sent instead. */
        __(
          "This site answered with HTTP %1$d instead of PressedMail's reply: %2$s",
          "pressedmail",
        ),
        response.status,
        excerpt || response.statusText || "-",
      ),
    } as Partial<T> & { message?: string };
  }
}

/**
 * Fetch + JSON parse for endpoints that should THROW on failure. A non-nonce 403 becomes a
 * `PermissionError`; other non-2xx becomes an `Error` carrying the status. Success returns
 * the parsed body.
 */
export async function apiJson<T = unknown>(
  input: string | URL,
  init: RequestInit = {},
  opts: ApiFetchOptions = {},
): Promise<T> {
  const res = await apiFetch(input, init, opts);
  if (!res.ok) {
    const body = (await res.json().catch(ignoreMalformedJson)) ?? {};
    assertResponsePrincipal(res);
    const fields = normalizeErrorFields(body);
    const message =
      typeof fields.message === "string"
        ? fields.message
        : sprintf(
            /* translators: %d: HTTP status code. */
            __(
              "The server returned an unexpected response (%d).",
              "pressedmail",
            ),
            res.status,
          );
    if (res.status === 403) {
      throw new PermissionError(
        message,
        typeof fields.code === "string" ? fields.code : undefined,
        fields.details,
      );
    }
    // Checked against the normalized code so the lock is still caught when the
    // response nests it under `data`, as WP_Error does.
    if (res.status === 423 && fields.code === MAILBOX_LOCKED_CODE) {
      throw new MailboxLockedError(message);
    }
    const err = new Error(message) as Error & {
      status?: number;
      code?: unknown;
      details?: unknown;
      data?: Record<string, unknown>;
    };
    err.status = res.status;
    err.code = fields.code;
    err.details = fields.details;
    // A validation error names its fields here (`fields`, `messages`).
    err.data = fields.data;
    throw err;
  }
  const body = (await res.json()) as T;
  assertResponsePrincipal(res);
  return body;
}

/**
 * Serialize a plain object to FormData using PHP-compatible array keys (`key[]`) so the PHP
 * endpoints (which read `$_POST['key']` / `$_POST['key'][]`) see the same multipart shape
 * the former `apiDataPostForm` produced.
 */
function objectToFormData(data: Record<string, unknown>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        form.append(`${key}[]`, String(item));
      }
    } else if (value instanceof Blob) {
      form.append(key, value);
    } else {
      form.append(key, String(value));
    }
  }
  return form;
}

async function toEnvelope<T>(res: Response): Promise<ApiResponse<T>> {
  let body: Record<string, unknown>;
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch (error) {
    ignoreMalformedJson(error);
    body = {};
  }
  assertResponsePrincipal(res);
  if (res.ok) {
    return body as ApiResponse<T>;
  }
  const fields = normalizeErrorFields(body);
  // Non-2xx: hand back a numeric-status envelope (the shape the former catch produced),
  // so callers' `status >= 400` / `status === "error"` checks still trip. The
  // normalized fields are lifted to the top level so envelope callers can read
  // a code without knowing whether it arrived nested.
  return {
    ...body,
    status: res.status,
    code: fields.code,
    message: fields.message,
    details: fields.details,
    type: typeof body.type === "string" ? body.type : "failed_to_fetch",
  } as ApiResponse<T>;
}

/**
 * POST a FormData (or plain object serialized to FormData) and resolve to the server's
 * envelope. Never throws except `SessionExpiredError`; network failures resolve to a
 * `{ status: 505, type: "failed_to_fetch" }` envelope (matching the former behaviour).
 * The BaseApi `apiDataPostForm` replacement.
 */
export async function apiForm<T = unknown>(
  url: string,
  data: FormData | Record<string, unknown>,
  init: RequestInit = {},
): Promise<ApiResponse<T>> {
  const body = data instanceof FormData ? data : objectToFormData(data);
  try {
    const res = await apiFetch(url, {
      ...init,
      method: init.method ?? "POST",
      body,
    });
    return await toEnvelope<T>(res);
  } catch (err) {
    if (err instanceof SessionExpiredError) throw err;
    return {
      status: 505,
      message: err instanceof Error ? err.message : String(err),
      type: "failed_to_fetch",
    } as ApiResponse<T>;
  }
}

/**
 * POST a JSON body and resolve to the server's envelope. Never throws except
 * `SessionExpiredError`. The BaseApi `apiDataPost` replacement.
 */
export async function apiPost<T = unknown>(
  url: string,
  data: unknown,
  init: RequestInit = {},
  opts: ApiFetchOptions = {},
): Promise<ApiResponse<T>> {
  try {
    const res = await apiFetch(
      url,
      {
        ...init,
        method: init.method ?? "POST",
        headers: { "Content-Type": "application/json", ...init.headers },
        body: JSON.stringify(data),
      },
      opts,
    );
    return await toEnvelope<T>(res);
  } catch (err) {
    if (err instanceof SessionExpiredError) throw err;
    return {
      status: 505,
      message: err instanceof Error ? err.message : String(err),
      type: "failed_to_fetch",
    } as ApiResponse<T>;
  }
}
