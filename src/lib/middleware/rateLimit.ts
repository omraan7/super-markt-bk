import { rateLimit } from 'express-rate-limit';
import { AppError } from '../error/AppError/AppError.js';

// In-memory store: counters reset on restart and are NOT shared between instances.
// This is fine for a single-instance deployment. Set TRUST_PROXY_HOPS when behind a proxy,
// otherwise every client appears to share the proxy's IP.

interface LimiterOptions {
  windowMs: number;
  limit: number;
  skipSuccessfulRequests?: boolean;
}

function createLimiter({ windowMs, limit, skipSuccessfulRequests = false }: LimiterOptions) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests,
    // Forward to the global error handler so 429s use the same response format.
    handler: (_req, _res, next) => {
      next(new AppError(429, 'Too many requests, please try again later', 'RATE_LIMITED'));
    },
  });
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;

export const rateLimiters = {
  // Storefront browsing. Generous because many mobile users can share one carrier IP.
  general: createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 1000 }),

  // Only failed logins count, so normal admin use is never blocked.
  login: createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 5, skipSuccessfulRequests: true }),

  // Every OTP request counts (prevents email spam).
  otpRequest: createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 3 }),

  // Only failed verifications count.
  otpVerify: createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 5, skipSuccessfulRequests: true }),

  // forgot-password / reset-password endpoints.
  passwordReset: createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 5 }),
};
