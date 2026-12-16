import { Router } from 'express';
import type { DependencyContainer } from 'tsyringe';
import { createAuthMiddleware } from '../../lib/middleware/auth.middleware.js';
import { rateLimiters } from '../../lib/middleware/rateLimit.js';
import { asyncHandler } from '../../lib/utils/asyncHandler.js';
import { validate } from '../../lib/validation/validation.js';
import { AuthController } from './controller/auth.controller.js';
import {
  confirmChangeEmailSchema,
  confirmChangePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  requestChangeEmailSchema,
  resetPasswordSchema,
} from './dto/auth.dto.js';

export function createAuthRouter(container: DependencyContainer): Router {
  const router = Router();
  const c = container.resolve(AuthController);
  const requireAdmin = createAuthMiddleware(container);
  const base = '/admin/auth';

  // Public
  router.post(`${base}/login`, rateLimiters.login, validate({ body: loginSchema }), asyncHandler(c.login));
  router.post(
    `${base}/forgot-password`,
    rateLimiters.otpRequest,
    rateLimiters.passwordReset,
    validate({ body: forgotPasswordSchema }),
    asyncHandler(c.forgotPassword),
  );
  router.post(
    `${base}/reset-password`,
    rateLimiters.otpVerify,
    rateLimiters.passwordReset,
    validate({ body: resetPasswordSchema }),
    asyncHandler(c.resetPassword),
  );

  router.post(`${base}/logout`, asyncHandler(c.logout)); // clears the login cookie

  // Authenticated admin
  router.get(`${base}/me`, requireAdmin, asyncHandler(c.me));
  router.post(
    `${base}/change-password/request`,
    requireAdmin,
    rateLimiters.otpRequest,
    asyncHandler(c.requestChangePassword),
  );
  router.post(
    `${base}/change-password/confirm`,
    requireAdmin,
    rateLimiters.otpVerify,
    validate({ body: confirmChangePasswordSchema }),
    asyncHandler(c.confirmChangePassword),
  );
  router.post(
    `${base}/change-email/request`,
    requireAdmin,
    rateLimiters.otpRequest,
    validate({ body: requestChangeEmailSchema }),
    asyncHandler(c.requestChangeEmail),
  );
  router.post(
    `${base}/change-email/confirm`,
    requireAdmin,
    rateLimiters.otpVerify,
    validate({ body: confirmChangeEmailSchema }),
    asyncHandler(c.confirmChangeEmail),
  );

  return router;
}
