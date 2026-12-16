import type { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import { env } from '../config/env.js';
import { AppError } from './AppError/AppError.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, `Route ${req.method} ${req.path} not found`, 'NOT_FOUND'));
};

// Errors thrown by body-parser (malformed JSON, payload too large) carry a 4xx status.
function getHttpStatus(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    const status = (err as { statusCode?: unknown; status?: unknown }).statusCode
      ?? (err as { status?: unknown }).status;
    if (typeof status === 'number' && status >= 400 && status < 500) return status;
  }
  return undefined;
}

function toAppError(err: unknown): AppError | undefined {
  if (err instanceof AppError) return err;

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return new AppError(413, 'Image is too large (max 4 MB)', 'PAYLOAD_TOO_LARGE');
    }
    return new AppError(400, 'Invalid file upload (max 4 images, field name must match)', 'INVALID_UPLOAD');
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002':
        return new AppError(409, 'A record with the same unique value already exists', 'CONFLICT');
      case 'P2003':
        return new AppError(409, 'This record is referenced by other records', 'CONFLICT');
      case 'P2025':
        return new AppError(404, 'Resource not found', 'NOT_FOUND');
    }
  }

  const status = getHttpStatus(err);
  if (status) {
    const message = status === 413 ? 'Request body too large' : 'Invalid request';
    return new AppError(status, message, status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST');
  }

  return undefined;
}

export const globalErrorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const appError = toAppError(err);

  if (appError) {
    res.status(appError.statusCode).json({
      success: false,
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.details !== undefined && { details: appError.details }),
      },
    });
    return;
  }

  // Unexpected error: log it (never the request body), return a generic message.
  console.error('Unhandled error:', err);
  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      ...(env.NODE_ENV === 'development' && err instanceof Error && { stack: err.stack }),
    },
  });
};
