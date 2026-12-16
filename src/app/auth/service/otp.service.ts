import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Otp, OtpPurpose } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import { env } from '../../../lib/config/env.js';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import type { OtpRepo } from '../repo/otp.repo.js';
import {
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
} from '../model/otp.model.js';

const invalidCode = () => new AppError(400, 'Invalid or expired verification code', 'OTP_INVALID');

@injectable()
export class OtpService {
  constructor(@inject(TOKENS.OtpRepo) private readonly otpRepo: OtpRepo) {}

  // Keyed hash (HMAC) so a leaked database does not allow trivially reversing the 6-digit codes.
  private hash(adminId: string, purpose: OtpPurpose, code: string): string {
    return createHmac('sha256', env.JWT_SECRET).update(`${adminId}:${purpose}:${code}`).digest('hex');
  }

  /**
   * Creates a new OTP (invalidating older ones). Enforces the resend cooldown.
   * Returns the plain code ONLY so the caller can e-mail it; it is never stored or logged.
   */
  async issue(
    adminId: string,
    purpose: OtpPurpose,
    newEmail?: string,
  ): Promise<{ otpId: string; code: string }> {
    const latest = await this.otpRepo.findLatest(adminId, purpose);
    if (latest) {
      const waitMs = OTP_RESEND_COOLDOWN_MS - (Date.now() - latest.createdAt.getTime());
      if (waitMs > 0) {
        throw new AppError(
          429,
          `Please wait ${Math.ceil(waitMs / 1000)} seconds before requesting another code`,
          'OTP_COOLDOWN',
        );
      }
    }

    const code = randomInt(0, 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, '0');
    const otp = await this.otpRepo.replaceActive({
      adminId,
      purpose,
      codeHash: this.hash(adminId, purpose, code),
      newEmail,
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
    });
    return { otpId: otp.id, code };
  }

  /**
   * Validates a code (expiry, attempt limit, hash). Does NOT consume it: the caller consumes it
   * with otpRepo.markUsed inside the same transaction that applies the change.
   */
  async verify(adminId: string, purpose: OtpPurpose, code: string): Promise<Otp> {
    const otp = await this.otpRepo.findLatestActive(adminId, purpose);
    if (!otp) throw invalidCode();

    if (otp.expiresAt.getTime() <= Date.now()) {
      await this.otpRepo.markUsed(otp.id);
      throw invalidCode();
    }

    // Count the attempt first (atomically) so parallel guesses cannot exceed the limit.
    const attempts = await this.otpRepo.incrementAttempts(otp.id);
    if (attempts > OTP_MAX_ATTEMPTS) {
      await this.otpRepo.markUsed(otp.id);
      throw new AppError(400, 'Too many attempts, request a new code', 'OTP_ATTEMPTS_EXCEEDED');
    }

    const expected = Buffer.from(otp.codeHash, 'hex');
    const actual = Buffer.from(this.hash(adminId, purpose, code), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      if (attempts >= OTP_MAX_ATTEMPTS) await this.otpRepo.markUsed(otp.id);
      throw invalidCode();
    }

    return otp;
  }

  /** Removes an OTP that could not be e-mailed, so the cooldown does not block a retry. */
  discard(otpId: string): Promise<void> {
    return this.otpRepo.delete(otpId);
  }
}
