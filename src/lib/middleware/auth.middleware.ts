import type { Request, RequestHandler } from 'express';
import type { DependencyContainer } from 'tsyringe';
import { AppError } from '../error/AppError/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { TOKENS } from '../di/tokenSingleton.js';
import { env } from '../config/env.js';
import { AUTH_COOKIE, readCookie } from '../utils/cookie.js';
import type { TokenService } from '../../app/auth/service/token.service.js';
import type { AdminRepo } from '../../app/auth/repo/admin.repo.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

declare global {
  namespace Express {
    interface Request {
      admin?: { id: string; email: string };
    }
  }
}

// The token comes from `Authorization: Bearer <jwt>` (API clients, Swagger) or from the httpOnly login cookie (browser).
// Cookie requests that change data must come from an allowed frontend origin (CSRF protection).
// 1. verify signature + expiry  2. load the admin  3. compare tokenVersion with the database.
export function createAuthMiddleware(container: DependencyContainer): RequestHandler {
  const tokenService = container.resolve<TokenService>(TOKENS.TokenService);
  const adminRepo = container.resolve<AdminRepo>(TOKENS.AdminRepo);

  return asyncHandler(async (req, _res, next) => {
    const header = req.headers.authorization;
    let token: string | undefined;
    if (header?.startsWith('Bearer ')) {
      token = header.slice(7);
    } else {
      token = readCookie(req, AUTH_COOKIE);
      if (token && !SAFE_METHODS.has(req.method)) {
        const origin = req.headers.origin;
        if (!origin || !env.FRONTEND_URL.includes(origin)) {
          throw new AppError(403, 'Request origin is not allowed', 'FORBIDDEN');
        }
      }
    }
    if (!token) throw AppError.unauthorized();

    const payload = tokenService.verify(token);
    const admin = await adminRepo.findById(payload.sub);
    if (!admin || admin.tokenVersion !== payload.tokenVersion) {
      throw AppError.unauthorized('Invalid or expired token');
    }

    req.admin = { id: admin.id, email: admin.email };
    next();
  });
}

export function requireAdminId(req: Request): string {
  if (!req.admin) throw AppError.unauthorized();
  return req.admin.id;
}
