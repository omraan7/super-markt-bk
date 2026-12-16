import multer from 'multer';
import type { Request, RequestHandler } from 'express';
import { AppError } from '../error/AppError/AppError.js';

// 4 MB: Vercel serverless functions reject request bodies above 4.5 MB.
const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4 MB
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 4 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) return cb(null, true);
    cb(new AppError(400, 'Only JPEG, PNG or WebP images are allowed', 'INVALID_FILE_TYPE'));
  },
});

// The client-declared mimetype can be faked, so also check the real file signature.
function hasImageSignature(buf: Buffer): boolean {
  const jpeg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png =
    buf.length > 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp =
    buf.length > 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return jpeg || png || webp;
}

const checkFiles: RequestHandler = (req: Request, _res, next) => {
  const files: Express.Multer.File[] = req.file
    ? [req.file]
    : Array.isArray(req.files)
      ? req.files
      : [];
  if (files.length === 0) return next(AppError.badRequest('No image file provided'));
  if (files.some((f) => !hasImageSignature(f.buffer))) {
    return next(new AppError(400, 'File content is not a valid image', 'INVALID_FILE_TYPE'));
  }
  next();
};

export const uploadSingleImage = (field: string): RequestHandler[] => [upload.single(field), checkFiles];
export const uploadImages = (field: string, max: number): RequestHandler[] => [
  upload.array(field, max),
  checkFiles,
];
