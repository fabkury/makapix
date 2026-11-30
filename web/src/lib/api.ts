export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

function normalizeBaseUrl(url: string): string {
  // Remove trailing slashes for consistent URL joining.
  return url.replace(/\/+$/, "");
}

const publicBaseUrl = normalizeBaseUrl(
  process.env.NEXT_PUBLIC_API_BASE_URL ??
    (typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost"),
);

const LOGOUT_MARKER_KEY = "makapix_logged_out_at_ms";

export function markLoggedOut(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LOGOUT_MARKER_KEY, String(Date.now()));
  } catch {
    // ignore
  }
}

export function clearLoggedOutMarker(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LOGOUT_MARKER_KEY);
  } catch {
    // ignore
  }
}

export function wasRecentlyLoggedOut(withinMs = 10 * 60 * 1000): boolean {
  if (typeof window === "undefined") return false;
  try {
    const v = localStorage.getItem(LOGOUT_MARKER_KEY);
    if (!v) return false;
    const t = Number(v);
    if (!isFinite(t)) return false;
    return Date.now() - t < withinMs;
  } catch {
    return false;
  }
}

// Token refresh state to prevent multiple simultaneous refresh attempts
let isRefreshing = false;
let refreshPromise: Promise<boolean> | null = null;
let refreshDisabledUntilMs = 0;
let lastRefreshFailureKind: "auth" | "transient" | null = null;

/**
 * Decode a JWT token and extract its payload
 */
function decodeJwtPayload(
  token: string,
): { exp?: number; iat?: number } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(atob(parts[1]));
    return payload;
  } catch {
    return null;
  }
}

/**
 * Check if the access token is expired or about to expire (within 60 seconds)
 */
export function isTokenExpired(token: string, bufferSeconds = 60): boolean {
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return true;

  const now = Math.floor(Date.now() / 1000);
  return payload.exp <= now + bufferSeconds;
}

/**
 * Get the stored access token from localStorage
 */
export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("access_token");
}

/**
 * Get the stored refresh token from localStorage
 *
 * NOTE: Refresh tokens are now stored in HttpOnly cookies and not accessible to JavaScript.
 * This function returns null as refresh tokens are handled server-side via cookies.
 */
export function getRefreshToken(): string | null {
  // Refresh token is now in HttpOnly cookie, not accessible to JavaScript
  return null;
}

/**
 * Store tokens in localStorage
 *
 * NOTE: Refresh tokens are now stored in HttpOnly cookies and should not be stored in localStorage.
 * Only the access token is stored in localStorage (short-lived).
 */
export function storeTokens(
  accessToken: string,
  refreshToken?: string | null,
): void {
  if (typeof window === "undefined") return;
  localStorage.setItem("access_token", accessToken);
  // Successful token storage should re-enable refresh attempts immediately.
  refreshDisabledUntilMs = 0;
  clearLoggedOutMarker();
  // Refresh token is now stored in HttpOnly cookie, not in localStorage
  // Clean up old refresh token if it exists (migration from old system)
  localStorage.removeItem("refresh_token");
}

/**
 * Clear all auth tokens from localStorage
 */
export function clearTokens(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem("access_token");
  localStorage.removeItem("refresh_token");
  localStorage.removeItem("user_id");
  localStorage.removeItem("user_handle");
  localStorage.removeItem("avatar_url");
  localStorage.removeItem("is_moderator");
}

/**
 * Attempt to refresh the access token using the refresh token
 * Returns true if successful, false otherwise
 *
 * IMPORTANT: This function is conservative about clearing tokens.
 * We only clear tokens on definitive auth failures (401/403), not on
 * transient errors like network issues or server errors (5xx).
 * This prevents session loss due to temporary connectivity problems.
 */
export async function refreshAccessToken(): Promise<boolean> {
  const nowMs = Date.now();
  if (nowMs < refreshDisabledUntilMs) {
    // Avoid hammering the server / spamming logs when refresh is definitively failing.
    return false;
  }

  // If already refreshing, wait for the existing refresh to complete
  if (isRefreshing && refreshPromise) {
    console.log("[Auth] Refresh already in progress, waiting...");
    return refreshPromise;
  }

  // Refresh token is now in HttpOnly cookie, so we don't need to check for it
  // The cookie will be sent automatically with credentials: "include"

  isRefreshing = true;
  refreshPromise = (async () => {
    try {
      console.log("[Auth] Attempting to refresh access token...");
      const response = await fetch(`${publicBaseUrl}/api/auth/refresh`, {
        method: "POST",
        credentials: "include", // CRITICAL: Include cookies (refresh token is in cookie)
        headers: {
          "Content-Type": "application/json",
        },
        // No body needed - refresh token is in HttpOnly cookie
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => "Unknown error");
        console.error(
          `[Auth] Refresh failed (${response.status}): ${errorText}`,
        );

        // Only clear tokens on definitive auth failures
        // 401 = Invalid/expired token (server confirmed it's bad)
        // 403 = User banned/deactivated
        // Do NOT clear on 5xx errors - those are server issues, token might still be valid
        if (response.status === 401 || response.status === 403) {
          lastRefreshFailureKind = "auth";
          console.log("[Auth] Definitive auth failure, clearing tokens");
          clearTokens();
          // Stop repeated attempts until user action (login) or a short cooldown.
          refreshDisabledUntilMs = Date.now() + 5 * 60 * 1000; // 5 minutes
        } else {
          lastRefreshFailureKind = "transient";
          console.log("[Auth] Server error, keeping tokens for retry");
          // Brief cooldown to prevent tight refresh loops during transient failures.
          refreshDisabledUntilMs = Date.now() + 10 * 1000; // 10 seconds
        }
        return false;
      }

      const data = await response.json();

      // Validate the response has required fields
      if (!data.token) {
        console.error("[Auth] Refresh response missing access token");
        // This is a server bug, but we shouldn't clear tokens -
        // the old refresh token might still work (grace period)
        return false;
      }

      // Store the new access token (refresh token is automatically updated in cookie by server)
      storeTokens(data.token);
      lastRefreshFailureKind = null;
      console.log("[Auth] Tokens refreshed successfully");

      // Update all user data from response
      if (data.user_id) {
        localStorage.setItem("user_id", String(data.user_id));
      }
      if (data.user_key) {
        localStorage.setItem("user_key", data.user_key);
      }
      if (data.public_sqid) {
        localStorage.setItem("public_sqid", data.public_sqid);
      }
      if (data.user_handle) {
        localStorage.setItem("user_handle", data.user_handle);
      }

      return true;
    } catch (error) {
      // Network errors, timeouts, etc. - don't clear tokens!
      // The refresh token might still be valid, and the server has a grace period
      lastRefreshFailureKind = "transient";
      console.error(
        "[Auth] Failed to refresh token (network/transient error):",
        error,
      );
      console.log(
        "[Auth] Keeping tokens - error may be transient, will retry later",
      );
      refreshDisabledUntilMs = Date.now() + 10 * 1000; // 10 seconds
      return false;
    } finally {
      isRefreshing = false;
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

/**
 * Make an authenticated API request with automatic token refresh
 * If the token is expired or about to expire, it will attempt to refresh first
 * If the request returns 401, it will try to refresh and retry once
 */
export async function authenticatedFetch(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  let accessToken = getAccessToken();

  // Check if token needs refresh before making the request
  if (accessToken && isTokenExpired(accessToken)) {
    console.log("[Auth] Access token expired, attempting pre-request refresh");
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      accessToken = getAccessToken();
    } else {
      // IMPORTANT:
      // - If refresh failed due to transient issues (5xx/network), do NOT force a logout by
      //   synthesizing a 401. Return a retryable error so callers can show a message and retry.
      // - If refresh failed definitively (401/403), return 401.
      if (lastRefreshFailureKind === "transient") {
        return new Response(null, {
          status: 503,
          statusText: "Auth refresh temporarily unavailable",
        });
      }
      return new Response(null, {
        status: 401,
        statusText: "Token refresh failed",
      });
    }
  }

  // Make the request with the current token
  const makeRequest = async (token: string | null): Promise<Response> => {
    const headers: HeadersInit = {
      ...options.headers,
    };

    if (token) {
      (headers as Record<string, string>)["Authorization"] = `Bearer ${token}`;
    }

    return fetch(url, {
      ...options,
      credentials: "include", // CRITICAL: Include cookies for all authenticated requests
      headers,
    });
  };

  let response = await makeRequest(accessToken);

  // If we get a 401, try to refresh the token and retry once
  if (response.status === 401 && accessToken) {
    console.log("[Auth] Got 401 from API, attempting token refresh");
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      accessToken = getAccessToken();
      console.log("[Auth] Refresh successful, retrying request");
      response = await makeRequest(accessToken);
    } else {
      console.log("[Auth] Refresh failed after 401");
    }
  }

  return response;
}

/**
 * Error thrown by the typed JSON helpers, carrying the HTTP status so
 * callers can switch on it (401 -> clearTokens+redirect, 403/404 -> message)
 * instead of parsing it out of the message string.
 */
export class ApiRequestError extends Error {
  constructor(
    public status: number,
    body: string,
  ) {
    super(`Request failed (${status}): ${body}`);
    this.name = "ApiRequestError";
  }
}

/**
 * Make an authenticated JSON request with automatic token refresh
 */
export async function authenticatedRequestJson<TResponse>(
  path: string,
  options: RequestInit = {},
  method: HttpMethod = "GET",
): Promise<TResponse> {
  const url = path.startsWith("http") ? path : `${publicBaseUrl}${path}`;

  const response = await authenticatedFetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    ...options,
  });

  if (!response.ok) {
    const body = await response.text();
    throw new ApiRequestError(response.status, body);
  }

  return response.json() as Promise<TResponse>;
}

/**
 * Make an authenticated POST request with JSON body
 */
export async function authenticatedPostJson<TResponse>(
  path: string,
  payload: unknown,
): Promise<TResponse> {
  return authenticatedRequestJson<TResponse>(
    path,
    { body: JSON.stringify(payload) },
    "POST",
  );
}

/**
 * Logout the current user by calling the logout endpoint.
 * This revokes the refresh token in the database and clears the cookie.
 *
 * Note: The logout endpoint requires authentication, but we handle failures gracefully.
 * Even if the API call fails (e.g., expired access token), we still clear local storage.
 */
export async function logout(): Promise<void> {
  // Mark explicit logout so the app doesn't immediately try "refresh from cookie" on navigation.
  markLoggedOut();
  try {
    // Try to call logout API with authentication
    // This will revoke the refresh token in the database and clear the cookie
    const response = await authenticatedFetch(
      `${publicBaseUrl}/api/auth/logout`,
      {
        method: "POST",
        credentials: "include", // CRITICAL: Include cookies
        headers: {
          "Content-Type": "application/json",
        },
      },
    );

    // Logout endpoint returns 204 on success, but we don't need to check
    // If it fails (401, etc.), we'll still clear local storage
    if (!response.ok && response.status !== 401) {
      console.warn(
        `[Auth] Logout API returned ${response.status}, but continuing with cleanup`,
      );
    }
  } catch (error) {
    console.error("[Auth] Logout API call failed:", error);
    // Continue with local cleanup even if API call fails
  } finally {
    // Always clear local storage regardless of API call success
    // This ensures the user appears logged out even if the API call failed
    clearTokens();
  }
}

// ============================================================================
// Legacy API functions (kept for backward compatibility)
// ============================================================================

export async function requestJson<TResponse>(
  path: string,
  options: RequestInit = {},
  method: HttpMethod = "GET",
): Promise<TResponse> {
  const url = `${publicBaseUrl}${path}`;
  const response = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    ...options,
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Request failed (${response.status}): ${body}`);
  }

  return response.json() as Promise<TResponse>;
}

export async function postJson<TResponse>(
  path: string,
  payload: unknown,
): Promise<TResponse> {
  return requestJson<TResponse>(
    path,
    { body: JSON.stringify(payload) },
    "POST",
  );
}

// ============================================================================
// Player API functions
// ============================================================================

export interface PlayerCapabilitySpecs {
  pause?: Record<string, never>;
  brightness?: { min: number; max: number; step: number };
  rotation?: { values: number[] };
  mirror?: { values: string[] };
}

export interface Player {
  id: string;
  player_key: string;
  name: string | null;
  device_model: string | null;
  firmware_version: string | null;
  registration_status: string;
  connection_status: string;
  last_seen_at: string | null;
  // No MQTT session, but made an HTTPS request recently (display-only).
  https_active?: boolean;
  current_post_id: number | null;
  cert_expires_at: string | null;
  registered_at: string | null;
  created_at: string;
  capabilities: PlayerCapabilitySpecs | null;
  is_paused: boolean | null;
  brightness: number | null;
  rotation: number | null;
  mirror: string | null;
}

export interface PlayerProvisionResponse {
  player_key: string;
  registration_code: string;
  registration_code_expires_at: string;
  mqtt_broker: { host: string; port: number };
}

export interface PlayerRegisterRequest {
  registration_code: string;
  name: string;
}

export interface PlayerCommandRequest {
  command_type: "swap_next" | "swap_back" | "show_artwork" | "play_channel";
  post_id?: number;
  // Channel identification (for play_channel)
  channel_name?: string; // 'promoted', 'all', or 'by_user'
  hashtag?: string; // hashtag without #
  user_sqid?: string; // user's sqid for profile channels
  user_handle?: string; // user's handle (for by_user channel)
}

export interface PlayerCommandResponse {
  command_id: string;
  status: "sent";
}

export interface PlayerCommandAllResponse {
  sent_count: number;
  commands: PlayerCommandResponse[];
}

export interface PlayerRenewCertResponse {
  cert_expires_at: string;
  message: string;
}

export interface TLSCertBundle {
  ca_pem: string;
  cert_pem: string;
  key_pem: string;
  broker: { host: string; port: number };
}

/**
 * List all players for a user
 */
export async function listPlayers(sqid: string): Promise<{ items: Player[] }> {
  return authenticatedRequestJson<{ items: Player[] }>(`/api/u/${sqid}/player`);
}

/**
 * Get a single player
 */
export async function getPlayer(
  sqid: string,
  playerId: string,
): Promise<Player> {
  return authenticatedRequestJson<Player>(`/api/u/${sqid}/player/${playerId}`);
}

/**
 * Register a player using registration code
 */
export async function registerPlayer(
  payload: PlayerRegisterRequest,
): Promise<Player> {
  return authenticatedPostJson<Player>("/api/player/register", payload);
}

/**
 * Update player name
 */
export async function updatePlayer(
  sqid: string,
  playerId: string,
  name: string,
): Promise<Player> {
  return authenticatedRequestJson<Player>(
    `/api/u/${sqid}/player/${playerId}`,
    { body: JSON.stringify({ name }) },
    "PATCH",
  );
}

/**
 * Delete a player
 */
export async function deletePlayer(
  sqid: string,
  playerId: string,
): Promise<void> {
  const url = `/api/u/${sqid}/player/${playerId}`;
  const response = await authenticatedFetch(`${publicBaseUrl}${url}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Request failed (${response.status}): ${body}`);
  }
}

/**
 * Optional player commands (only valid if the capability is declared).
 */
export async function setPlayerPause(
  sqid: string,
  playerId: string,
  paused: boolean,
): Promise<PlayerCommandResponse> {
  return authenticatedPostJson<PlayerCommandResponse>(
    `/api/u/${sqid}/player/${playerId}/pause`,
    { paused },
  );
}

export async function setPlayerBrightness(
  sqid: string,
  playerId: string,
  value: number,
): Promise<PlayerCommandResponse> {
  return authenticatedPostJson<PlayerCommandResponse>(
    `/api/u/${sqid}/player/${playerId}/brightness`,
    { value },
  );
}

export async function setPlayerRotation(
  sqid: string,
  playerId: string,
  value: number,
): Promise<PlayerCommandResponse> {
  return authenticatedPostJson<PlayerCommandResponse>(
    `/api/u/${sqid}/player/${playerId}/rotation`,
    { value },
  );
}

export async function setPlayerMirror(
  sqid: string,
  playerId: string,
  value: string,
): Promise<PlayerCommandResponse> {
  return authenticatedPostJson<PlayerCommandResponse>(
    `/api/u/${sqid}/player/${playerId}/mirror`,
    { value },
  );
}

/**
 * Send command to a player
 */
export async function sendPlayerCommand(
  sqid: string,
  playerId: string,
  command: PlayerCommandRequest,
): Promise<PlayerCommandResponse> {
  return authenticatedPostJson<PlayerCommandResponse>(
    `/api/u/${sqid}/player/${playerId}/command`,
    command,
  );
}

/**
 * Send command to all user's players
 */
export async function sendCommandToAllPlayers(
  sqid: string,
  command: PlayerCommandRequest,
): Promise<PlayerCommandAllResponse> {
  return authenticatedPostJson<PlayerCommandAllResponse>(
    `/api/u/${sqid}/player/command/all`,
    command,
  );
}

/**
 * Renew player certificate
 */
export async function renewPlayerCert(
  sqid: string,
  playerId: string,
): Promise<PlayerRenewCertResponse> {
  return authenticatedPostJson<PlayerRenewCertResponse>(
    `/api/u/${sqid}/player/${playerId}/renew-cert`,
    {},
  );
}

/**
 * Download player certificates
 */
export async function downloadPlayerCerts(
  sqid: string,
  playerId: string,
): Promise<TLSCertBundle> {
  return authenticatedRequestJson<TLSCertBundle>(
    `/api/u/${sqid}/player/${playerId}/certs`,
  );
}

// ---------------------------------------------------------------------------
// .mkpx layers-file attachments (docs/mkpx-upload/)
// ---------------------------------------------------------------------------

export interface MkpxConfig {
  enabled: boolean;
  max_file_bytes: number;
}

let mkpxConfigPromise: Promise<MkpxConfig | null> | null = null;

/**
 * Capability discovery: the server advertises mkpx support via
 * GET /api/config -> upload.mkpx. Absent or disabled means every mkpx
 * menu item must stay hidden (also protects against a web deploy running
 * against a rolled-back API). Cached for the page lifetime; the endpoint
 * itself is ETag/300s-cached server-side.
 */
export function getMkpxConfig(): Promise<MkpxConfig | null> {
  if (!mkpxConfigPromise) {
    mkpxConfigPromise = fetch(`${publicBaseUrl}/api/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        const mkpx = cfg?.upload?.mkpx;
        return mkpx && mkpx.enabled ? (mkpx as MkpxConfig) : null;
      })
      .catch(() => null);
  }
  return mkpxConfigPromise;
}

// ---------------------------------------------------------------------------
// UGC safety: moderation config, reporting, blocking (docs/ugc-safety/)
// ---------------------------------------------------------------------------

export interface ReportReason {
  code: string;
  label: string;
}

export interface ModerationConfig {
  report_reasons: ReportReason[];
  contact_email: string;
  guidelines_url?: string;
  moderation_policy_url?: string;
  max_blocks_per_user?: number;
}

let moderationConfigPromise: Promise<ModerationConfig | null> | null = null;

/**
 * Capability discovery for the UGC-safety feature. The server advertises it via
 * GET /api/config -> moderation. Presence of the key is the feature gate (same
 * mechanism as mkpx and mod-hashtags): when absent, report/block affordances
 * must stay hidden. Cached for the page lifetime; the endpoint is cached
 * server-side.
 */
export function getModerationConfig(): Promise<ModerationConfig | null> {
  if (!moderationConfigPromise) {
    moderationConfigPromise = fetch(`${publicBaseUrl}/api/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        const mod = cfg?.moderation;
        return mod && Array.isArray(mod.report_reasons)
          ? (mod as ModerationConfig)
          : null;
      })
      .catch(() => null);
  }
  return moderationConfigPromise;
}

// ---------------------------------------------------------------------------
// Mentions (docs/mentions/)
// ---------------------------------------------------------------------------

export interface MentionsConfig {
  max_mentions_per_text: number;
}

let mentionsConfigPromise: Promise<MentionsConfig | null> | null = null;

/**
 * Capability discovery for mentions: GET /api/config -> max_mentions_per_text.
 * Presence of the key is the launch signal; when absent the composers stay
 * plain textareas. Cached for the page lifetime.
 */
export function getMentionsConfig(): Promise<MentionsConfig | null> {
  if (!mentionsConfigPromise) {
    mentionsConfigPromise = fetch(`${publicBaseUrl}/api/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        const max = cfg?.max_mentions_per_text;
        return typeof max === "number" && max > 0
          ? { max_mentions_per_text: max }
          : null;
      })
      .catch(() => null);
  }
  return mentionsConfigPromise;
}

export type MentionCandidateReason =
  | "owner"
  | "thread"
  | "following"
  | "follower"
  | "search";

export interface MentionCandidate {
  handle: string;
  public_sqid: string;
  avatar_url: string | null;
  reason: MentionCandidateReason;
}

/**
 * GET /api/user/mention-candidates. Auth required. `postId` (integer post id)
 * enables the owner/thread tiers. Returns [] on any non-OK response (incl.
 * the 429 rate limit) so the composer just shows nothing; aborts propagate.
 */
export async function getMentionCandidates(
  q: string,
  postId: number | null | undefined,
  signal?: AbortSignal,
  limit = 8,
): Promise<MentionCandidate[]> {
  const params = new URLSearchParams({ q, limit: String(limit) });
  if (postId != null) params.set("post_id", String(postId));
  const resp = await authenticatedFetch(
    `${publicBaseUrl}/api/user/mention-candidates?${params.toString()}`,
    { signal },
  );
  if (!resp.ok) return [];
  const data = (await resp.json().catch(() => null)) as {
    items?: MentionCandidate[];
  } | null;
  return Array.isArray(data?.items) ? data!.items : [];
}

export type MentionPolicy = "everyone" | "following" | "nobody";

export interface BlockedUserEntry {
  public_sqid: string;
  handle: string;
  avatar_url: string | null;
  blocked_at: string;
}

export interface BlockedUsersPage {
  items: BlockedUserEntry[];
  next_cursor: string | null;
}

/** Block a user by public_sqid. Auth required; 204 on success (idempotent). */
export async function blockUser(publicSqid: string): Promise<void> {
  const resp = await authenticatedFetch(
    `${publicBaseUrl}/api/user/u/${publicSqid}/block`,
    { method: "POST" },
  );
  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new Error(`Block failed (${resp.status}): ${body}`);
  }
}

/** Unblock a user by public_sqid. Auth required; 204 on success (idempotent). */
export async function unblockUser(publicSqid: string): Promise<void> {
  const resp = await authenticatedFetch(
    `${publicBaseUrl}/api/user/u/${publicSqid}/block`,
    { method: "DELETE" },
  );
  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new Error(`Unblock failed (${resp.status}): ${body}`);
  }
}

/** One entry of GET /me/remixes: a visible Remix of one of the caller's
 * works, plus which of the caller's works it declares as Parents
 * (docs/artwork-provenance/ L12). */
export interface RemixReceivedItem {
  post: {
    id: number;
    public_sqid: string;
    title: string;
    art_url: string;
    created_at: string;
    parent_count?: number;
    child_count?: number;
    owner?: {
      handle: string;
      public_sqid: string;
      avatar_url?: string | null;
    } | null;
  };
  my_parent_sqids: string[];
}

export interface RemixesReceivedPage {
  items: RemixReceivedItem[];
  next_cursor: string | null;
}

/** Remixes of any of the caller's works, newest first. Auth required. */
export async function getMyRemixes(
  cursor?: string | null,
  limit = 50,
): Promise<RemixesReceivedPage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  return authenticatedRequestJson<RemixesReceivedPage>(
    `/api/me/remixes?${params.toString()}`,
  );
}

/** The caller's blocked-users list (cursor-paginated). Auth required. */
export async function getMyBlocks(
  cursor?: string | null,
  limit = 50,
): Promise<BlockedUsersPage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  return authenticatedRequestJson<BlockedUsersPage>(
    `/api/me/blocks?${params.toString()}`,
  );
}

/** Download a post's layers file. Requires login (401 otherwise). */
export async function downloadMkpx(publicSqid: string): Promise<Blob> {
  const resp = await authenticatedFetch(
    `${publicBaseUrl}/api/d/${publicSqid}.mkpx`,
  );
  if (!resp.ok) {
    throw new Error(`Layers file download failed (${resp.status})`);
  }
  return resp.blob();
}

/**
 * Attach a layers file to an existing post, or replace the current one
 * (author only). Returns the updated post payload.
 */
export async function attachMkpx<TPost = unknown>(
  postId: number,
  file: File,
): Promise<TPost> {
  const formData = new FormData();
  formData.append("mkpx", file);
  const resp = await authenticatedFetch(
    `${publicBaseUrl}/api/post/${postId}/mkpx`,
    { method: "POST", body: formData },
  );
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Attach failed (${resp.status}): ${body}`);
  }
  return resp.json() as Promise<TPost>;
}

/** Remove a post's layers file (author only). Returns the updated post. */
export async function detachMkpx<TPost = unknown>(
  postId: number,
): Promise<TPost> {
  const resp = await authenticatedFetch(
    `${publicBaseUrl}/api/post/${postId}/mkpx`,
    { method: "DELETE" },
  );
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Remove failed (${resp.status}): ${body}`);
  }
  return resp.json() as Promise<TPost>;
}

export interface MeCapabilities {
  /** True when the user has Trust (auto_public_approval): uploads are
   *  auto-approved for public release instead of entering the mod queue. */
  can_post_public: boolean;
  can_moderate: boolean;
  can_own_players: boolean;
}

export interface MeResponse {
  roles?: string[];
  user?: {
    id: number;
    user_key: string;
    public_sqid?: string;
    handle: string;
    avatar_url?: string | null;
    mention_policy?: MentionPolicy;
  };
  capabilities?: MeCapabilities | null;
}

/** Fetch the current user's identity (handle, user_key, avatar_url, roles). */
export async function getMe(): Promise<MeResponse> {
  return authenticatedRequestJson<MeResponse>("/api/auth/me");
}

/**
 * Set the current user's avatar from an existing artwork post
 * ("use as profile photo"). The server copies the artwork bytes into the
 * avatar vault, so the avatar survives later changes to the post.
 * Returns the updated user payload (incl. the new avatar_url).
 * Throws an Error with a `status` property on failure so callers can
 * tailor the message (e.g. 429 rate limit).
 */
export async function setAvatarFromPost(
  userKey: string,
  postSqid: string,
): Promise<{ avatar_url?: string | null }> {
  const resp = await authenticatedFetch(
    `${publicBaseUrl}/api/user/${userKey}/avatar/from-post`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ post_sqid: postSqid }),
    },
  );
  if (!resp.ok) {
    const data = (await resp.json().catch(() => ({}))) as { detail?: string };
    const err = new Error(
      data.detail || `Could not set profile photo (${resp.status})`,
    ) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }
  return resp.json();
}

async function bannerError(resp: Response, fallback: string): Promise<Error> {
  const data = (await resp.json().catch(() => ({}))) as {
    detail?: string;
    code?: string;
  };
  const err = new Error(
    typeof data.detail === "string" ? data.detail : fallback,
  ) as Error & { status?: number; code?: string };
  err.status = resp.status;
  err.code = data.code;
  return err;
}

/**
 * Choose the current user's profile banner, or move the current one
 * (docs/profile-banner/). `position` is the vertical focus, 0 top .. 100
 * bottom. Throws an Error carrying `status` and `code` on failure.
 */
export async function setProfileBanner(
  postSqid: string,
  position: number,
): Promise<import("../types/profile").ProfileBanner> {
  const resp = await authenticatedFetch(`${publicBaseUrl}/api/user/me/banner`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ post_sqid: postSqid, position }),
  });
  if (!resp.ok) {
    throw await bannerError(resp, `Could not set the banner (${resp.status})`);
  }
  return resp.json();
}

/** Remove the current user's profile banner. */
export async function removeProfileBanner(): Promise<void> {
  const resp = await authenticatedFetch(`${publicBaseUrl}/api/user/me/banner`, {
    method: "DELETE",
  });
  if (!resp.ok) {
    throw await bannerError(
      resp,
      `Could not remove the banner (${resp.status})`,
    );
  }
}

/**
 * Fetch owner/moderator statistics for a post (docs/artwork-views/).
 * `refresh` invalidates the server-side cache and recomputes.
 */
export async function getPostStats(
  postId: string | number,
  refresh = false,
): Promise<import("../types/stats").PostStatsResponse> {
  return authenticatedRequestJson(
    `/api/post/${postId}/stats${refresh ? "?refresh=true" : ""}`,
  );
}

/**
 * Fetch the artist dashboard (aggregate stats + paginated per-post list).
 */
export async function getArtistDashboard(
  sqid: string,
  page = 1,
  pageSize = 20,
): Promise<import("../types/stats").ArtistDashboardResponse> {
  return authenticatedRequestJson(
    `/api/user/${sqid}/artist-dashboard?page=${page}&page_size=${pageSize}`,
  );
}
