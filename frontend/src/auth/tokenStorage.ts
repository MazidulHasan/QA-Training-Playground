/**
 * Tokens are kept in localStorage so that a page reload keeps the session and
 * Playwright's `storageState` can capture a logged-in state for test reuse.
 */
const STORAGE_KEY = "qa_playground.auth";

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

export const AUTH_CHANGED_EVENT = "qa-playground:auth-changed";
export const SESSION_EXPIRED_EVENT = "qa-playground:session-expired";

export function getTokens(): StoredTokens | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredTokens) : null;
  } catch {
    return null;
  }
}

export function setTokens(tokens: StoredTokens): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

export function clearTokens(): void {
  localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}
