import {
  SESSION_EXPIRED_EVENT,
  clearTokens,
  getTokens,
  setTokens,
} from "@/auth/tokenStorage";
import type { ApiErrorBody, ApiErrorDetail, TokenResponse } from "./types";

export const API_BASE = "/api/v1";

/** An error returned by the API, carrying the standard error body fields. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ApiErrorDetail[];
  readonly requestId: string | null;

  constructor(status: number, code: string, message: string, details: ApiErrorDetail[] = [], requestId: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** Field-level messages keyed by field name, for form validation display. */
  fieldErrors(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const detail of this.details) {
      if (detail.field && !result[detail.field]) result[detail.field] = detail.message;
    }
    return result;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** Attach the access token (default true). */
  auth?: boolean;
  signal?: AbortSignal;
  /** Extra request headers, e.g. Idempotency-Key. */
  headers?: Record<string, string>;
}

let refreshInFlight: Promise<boolean> | null = null;

/** Exchanges the refresh token once, even if many requests fail at the same time. */
function refreshTokens(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const tokens = getTokens();
  if (!tokens) return Promise.resolve(false);

  refreshInFlight = fetch(`${API_BASE}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: tokens.refreshToken }),
  })
    .then(async (response) => {
      if (!response.ok) return false;
      const data = (await response.json()) as TokenResponse;
      setTokens({ accessToken: data.access_token, refreshToken: data.refresh_token });
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

async function toApiError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as ApiErrorBody;
    if (body?.error) {
      const { code, message, details, request_id } = body.error;
      return new ApiError(response.status, code, message, details ?? [], request_id);
    }
  } catch {
    // Non-JSON error body (e.g. a proxy error page).
  }
  return new ApiError(response.status, "HTTP_ERROR", `Request failed with status ${response.status}.`, [], response.headers.get("x-request-id"));
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}, isRetry = false): Promise<T> {
  const { method = "GET", body, auth = true, signal } = options;
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const tokens = auth ? getTokens() : null;
  if (tokens) headers.Authorization = `Bearer ${tokens.accessToken}`;

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError(0, "NETWORK_ERROR", "Unable to reach the server. Check your connection and try again.");
  }

  if (response.status === 401 && tokens && !isRetry) {
    const error = await toApiError(response.clone());
    if (error.code === "TOKEN_EXPIRED") {
      if (await refreshTokens()) return apiRequest<T>(path, options, true);
      clearTokens();
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    throw error;
  }

  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function errorMessage(error: unknown, fallback = "Something went wrong. Please try again."): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
