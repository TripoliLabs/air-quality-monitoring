import { createHash, randomBytes } from 'node:crypto';

/** Name of the cookie a signed-in browser carries. The page's scripts cannot read it. */
export const PLANNER_COOKIE = 'atrigrid_planner';
export const PLANNER_COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;
const TOKEN_PREFIX = 'agp_';

/** A new access key: 256 random bits, so it cannot be guessed and needs no slow hash. */
export function newPlannerToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export function hashPlannerToken(token: string): string {
  return createHash('sha256').update(token.trim()).digest('hex');
}

export function looksLikePlannerToken(value: string): boolean {
  return /^agp_[A-Za-z0-9_-]{43}$/.test(value.trim());
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function sessionCookie(token: string | null, secure: boolean): string {
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (secure) attrs.push('Secure');
  return token === null
    ? `${PLANNER_COOKIE}=; Max-Age=0; ${attrs.join('; ')}`
    : `${PLANNER_COOKIE}=${encodeURIComponent(token)}; Max-Age=${PLANNER_COOKIE_MAX_AGE_S}; ${attrs.join('; ')}`;
}

export interface Credentials {
  token: string;
  /** How it arrived: a browser's cookie, or a tool's Authorization header. */
  via: 'cookie' | 'bearer';
}

export function readCredentials(headers: {
  authorization?: string | string[];
  cookie?: string | string[];
}): Credentials | null {
  const auth = headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return { token, via: 'bearer' };
  }
  const cookie = readCookie(
    typeof headers.cookie === 'string' ? headers.cookie : undefined,
    PLANNER_COOKIE,
  );
  return cookie ? { token: cookie, via: 'cookie' } : null;
}

/**
 * A browser sends its cookie on its own, so a change that rides on the cookie
 * must come from our own pages: the Origin has to be the site itself. Tools
 * that send the key in a header are not exposed to this and are not checked.
 */
export function originAllowed(
  origin: string | undefined,
  host: string | undefined,
  allowed: string | undefined,
): boolean {
  if (!origin) return false;
  if (allowed && origin === allowed.replace(/\/$/, '')) return true;
  try {
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}
