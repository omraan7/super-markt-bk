import type { Response } from 'express';

// Consistent success format: { success: true, data, meta? }
export function sendSuccess<T>(res: Response, data: T, status = 200, meta?: Record<string, unknown>) {
  res.status(status).json({ success: true, data, ...(meta && { meta }) });
}
