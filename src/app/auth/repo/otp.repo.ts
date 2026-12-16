import type { OtpPurpose, PrismaClient } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import type { DbClient } from '../../../lib/db/database.js';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';

@injectable()
export class OtpRepo {
  constructor(@inject(TOKENS.Prisma) private readonly prisma: PrismaClient) {}

  /** Most recent OTP in any state (used for the resend cooldown). */
  findLatest(adminId: string, purpose: OtpPurpose) {
    return this.prisma.otp.findFirst({
      where: { adminId, purpose },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
  }

  findLatestActive(adminId: string, purpose: OtpPurpose) {
    return this.prisma.otp.findFirst({
      where: { adminId, purpose, usedAt: null },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Issues a new OTP and invalidates every older unused one, atomically. */
  replaceActive(data: {
    adminId: string;
    purpose: OtpPurpose;
    codeHash: string;
    newEmail?: string;
    expiresAt: Date;
  }): Promise<{ id: string }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.otp.updateMany({
        where: { adminId: data.adminId, purpose: data.purpose, usedAt: null },
        data: { usedAt: new Date() },
      });
      return tx.otp.create({ data, select: { id: true } });
    });
  }

  /** Atomic: returns the new attempt count, so parallel guesses cannot exceed the limit. */
  async incrementAttempts(id: string): Promise<number> {
    const otp = await this.prisma.otp.update({
      where: { id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    return otp.attempts;
  }

  /** Marks the OTP as used. Returns false if it was already used (prevents reuse races). */
  async markUsed(id: string, db: DbClient = this.prisma): Promise<boolean> {
    const result = await db.otp.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return result.count === 1;
  }

  async delete(id: string): Promise<void> {
    await this.prisma.otp.deleteMany({ where: { id } });
  }
}
