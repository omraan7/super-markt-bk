import jwt from 'jsonwebtoken';
import type { Request, Response } from 'express';
import { env } from '../config/env.js';

// Name of the login cookie. The frontend project has the same name in src/features/auth/constants.ts.
export const AUTH_COOKIE = 'sm_token';

const baseOptions = () => ({
  httpOnly: true, // JavaScript in the browser can never read the token
  secure: env.NODE_ENV === 'production' || env.COOKIE_SAMESITE === 'none',
  sameSite: env.COOKIE_SAMESITE,
  path: '/',
  ...(env.COOKIE_DOMAIN && { domain: env.COOKIE_DOMAIN }),
});

/** Reads one cookie from the Cookie header (no cookie-parser dependency needed). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Stores the JWT in the login cookie. The cookie expires together with the token. */
export function setAuthCookie(res: Response, token: string): void {
  const exp = (jwt.decode(token) as { exp?: number } | null)?.exp;
  const maxAge = exp ? Math.max(0, exp * 1000 - Date.now()) : undefined;
  res.cookie(AUTH_COOKIE, token, { ...baseOptions(), ...(maxAge !== undefined && { maxAge }) });
}

/**
 * Browser clients send `X-Auth-Mode: cookie`. They only use the httpOnly cookie, so the JWT is left out of
 * the response body and page JavaScript never receives it. Other clients keep getting `token` (backward compatible).
 */
export function authResponse<T extends { token: string }>(req: Request, result: T): Omit<T, 'token'> | T {
  if (req.headers['x-auth-mode'] !== 'cookie') return result;
  const { token: _token, ...rest } = result;
  return rest;
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE, baseOptions());
}
