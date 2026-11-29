import { describe, expect, it } from 'vitest';
import {
  hashPlannerToken,
  looksLikePlannerToken,
  newPlannerToken,
  originAllowed,
  PLANNER_COOKIE,
  readCookie,
  readCredentials,
  sessionCookie,
} from '../src/planner/planner-auth';

describe('planner access keys', () => {
  it('mints keys that are long, distinct and recognisable', () => {
    const a = newPlannerToken();
    const b = newPlannerToken();
    expect(a).toMatch(/^agp_[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(looksLikePlannerToken(a)).toBe(true);
    expect(looksLikePlannerToken('agp_short')).toBe(false);
    expect(looksLikePlannerToken("agp_' OR 1=1 --")).toBe(false);
  });

  it('stores a hash, never the key', () => {
    const token = newPlannerToken();
    const hash = hashPlannerToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token.slice(4));
    expect(hashPlannerToken(` ${token}\n`)).toBe(hash);
  });
});

describe('planner cookie', () => {
  it('is hidden from scripts, same-site only, and secure in production', () => {
    const cookie = sessionCookie('agp_abc', true);
    expect(cookie).toContain(`${PLANNER_COOKIE}=agp_abc`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Secure');
    expect(sessionCookie('agp_abc', false)).not.toContain('Secure');
    expect(sessionCookie(null, true)).toContain('Max-Age=0');
  });

  it('is read back from a Cookie header among others', () => {
    expect(readCookie(`a=1; ${PLANNER_COOKIE}=agp_x%2Fy; b=2`, PLANNER_COOKIE)).toBe('agp_x/y');
    expect(readCookie('a=1', PLANNER_COOKIE)).toBeNull();
    expect(readCookie(undefined, PLANNER_COOKIE)).toBeNull();
    expect(readCookie(`${PLANNER_COOKIE}=%E0%A4%A`, PLANNER_COOKIE)).toBeNull();
  });

  it('prefers a header key over the cookie and says which was used', () => {
    expect(readCredentials({ authorization: 'Bearer agp_h', cookie: `${PLANNER_COOKIE}=agp_c` })).toEqual(
      { token: 'agp_h', via: 'bearer' },
    );
    expect(readCredentials({ cookie: `${PLANNER_COOKIE}=agp_c` })).toEqual({
      token: 'agp_c',
      via: 'cookie',
    });
    expect(readCredentials({})).toBeNull();
    expect(readCredentials({ authorization: 'Basic abc' })).toBeNull();
  });
});

describe('where a cookie-backed change may come from', () => {
  it('accepts the site itself and the configured origin only', () => {
    expect(originAllowed('https://atrigrid.com', 'atrigrid.com', undefined)).toBe(true);
    expect(originAllowed('http://localhost:5173', 'localhost:3000', 'http://localhost:5173')).toBe(
      true,
    );
    expect(originAllowed('https://evil.example', 'atrigrid.com', 'https://atrigrid.com')).toBe(
      false,
    );
    expect(originAllowed(undefined, 'atrigrid.com', 'https://atrigrid.com')).toBe(false);
    expect(originAllowed('null', 'atrigrid.com', 'https://atrigrid.com')).toBe(false);
  });
});
