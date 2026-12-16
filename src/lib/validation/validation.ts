import type { RequestHandler } from 'express';
import { z, type ZodType } from 'zod';
import { AppError } from '../error/AppError/AppError.js';

interface ValidationSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

// Validates and replaces req.body / req.params / req.query with the parsed (typed, coerced) values.
// In Express 5 `req.query` is a getter, so it is redefined instead of assigned.
export const validate =
  (schemas: ValidationSchemas): RequestHandler =>
  (req, _res, next) => {
    const issues: { path: string; message: string }[] = [];

    for (const key of ['params', 'query', 'body'] as const) {
      const schema = schemas[key];
      if (!schema) continue;

      const result = schema.safeParse(req[key]);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({ path: [key, ...issue.path].join('.'), message: issue.message });
        }
        continue;
      }

      Object.defineProperty(req, key, {
        value: result.data,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }

    if (issues.length > 0) {
      return next(new AppError(400, 'Validation failed', 'VALIDATION_ERROR', issues));
    }
    next();
  };

// ---- Reusable schema pieces -------------------------------------------------

export const idParams = z.object({ id: z.uuid() });

// "true" / "false" query strings (z.coerce.boolean would treat "false" as true).
export const booleanQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

export const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export function buildMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

// Money: positive, max 2 decimals, fits Decimal(10,2).
export const moneySchema = z
  .number()
  .positive()
  .max(99_999_999.99)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'At most 2 decimal places');

// Quantity: non-negative, max 3 decimals, fits Decimal(10,3).
export const quantitySchema = z
  .number()
  .min(0)
  .max(9_999_999.999)
  .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'At most 3 decimal places');
