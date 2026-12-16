import jwt, { type SignOptions } from 'jsonwebtoken';
import { injectable } from 'tsyringe';
import { env } from '../../../lib/config/env.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import type { AdminWithVersion, TokenPayload } from '../authInterface/auth.interface.js';

@injectable()
export class TokenService {
  sign(admin: Pick<AdminWithVersion, 'id' | 'tokenVersion'>): string {
    return jwt.sign({ tokenVersion: admin.tokenVersion }, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: admin.id,
      expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    });
  }

  /** Checks signature and expiry only. The tokenVersion check happens in the auth middleware. */
  verify(token: string): TokenPayload {
    try {
      const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
      if (
        typeof decoded === 'object' &&
        typeof decoded.sub === 'string' &&
        typeof decoded.tokenVersion === 'number'
      ) {
        return { sub: decoded.sub, tokenVersion: decoded.tokenVersion };
      }
    } catch {
      // fall through
    }
    throw AppError.unauthorized('Invalid or expired token');
  }
}
