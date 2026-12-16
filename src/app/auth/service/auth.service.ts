import bcrypt from 'bcryptjs';
import type { OtpPurpose } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import type { MailService } from '../../../pkg/mail/mail.js';
import { otpEmail } from '../../../pkg/mail/templates.js';
import type { AdminRepo } from '../repo/admin.repo.js';
import type { OtpRepo } from '../repo/otp.repo.js';
import type { OtpService } from './otp.service.js';
import type { TokenService } from './token.service.js';
import { OTP_TTL_MINUTES } from '../model/otp.model.js';
import type { AdminWithVersion, AuthResult } from '../authInterface/auth.interface.js';

const BCRYPT_ROUNDS = 12;
const invalidCredentials = () => new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
const invalidCode = () => new AppError(400, 'Invalid or expired verification code', 'OTP_INVALID');

// Compared against when the e-mail is unknown, so response time does not reveal valid e-mails.
let dummyHash: string | undefined;

@injectable()
export class AuthService {
  constructor(
    @inject(TOKENS.AdminRepo) private readonly adminRepo: AdminRepo,
    @inject(TOKENS.OtpRepo) private readonly otpRepo: OtpRepo,
    @inject(TOKENS.OtpService) private readonly otpService: OtpService,
    @inject(TOKENS.TokenService) private readonly tokenService: TokenService,
    @inject(TOKENS.Mail) private readonly mail: MailService,
  ) {}

  private toResult(admin: AdminWithVersion): AuthResult {
    return {
      token: this.tokenService.sign(admin),
      admin: { id: admin.id, email: admin.email },
    };
  }

  private async sendOtp(to: string, purpose: OtpPurpose, otpId: string, code: string) {
    try {
      await this.mail.send({ to, ...otpEmail(purpose, code, OTP_TTL_MINUTES) });
    } catch (error) {
      await this.otpService.discard(otpId);
      console.error('Failed to send OTP email:', error instanceof Error ? error.message : error);
      throw new AppError(502, 'Could not send the verification email', 'MAIL_FAILED');
    }
  }

  async login(email: string, password: string): Promise<AuthResult> {
    const admin = await this.adminRepo.findByEmail(email);
    dummyHash ??= await bcrypt.hash('dummy-password', BCRYPT_ROUNDS);
    const valid = await bcrypt.compare(password, admin?.passwordHash ?? dummyHash);
    if (!admin || !valid) throw invalidCredentials();
    return this.toResult(admin);
  }

  async getMe(adminId: string) {
    const admin = await this.adminRepo.findById(adminId);
    if (!admin) throw AppError.unauthorized();
    return { id: admin.id, email: admin.email };
  }

  // ---- Forgot / reset password (public) ------------------------------------

  /** Always resolves, so the response never reveals whether the e-mail exists. */
  async forgotPassword(email: string): Promise<void> {
    const admin = await this.adminRepo.findByEmail(email);
    if (!admin) return;
    try {
      const { otpId, code } = await this.otpService.issue(admin.id, 'RESET_PASSWORD');
      await this.sendOtp(admin.email, 'RESET_PASSWORD', otpId, code);
    } catch (error) {
      // Cooldown / mail errors are intentionally hidden from the caller.
      if (!(error instanceof AppError)) throw error;
    }
  }

  async resetPassword(email: string, code: string, newPassword: string): Promise<void> {
    const admin = await this.adminRepo.findByEmail(email);
    if (!admin) throw invalidCode();

    const otp = await this.otpService.verify(admin.id, 'RESET_PASSWORD', code);
    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    await this.adminRepo.transaction(async (tx) => {
      if (!(await this.otpRepo.markUsed(otp.id, tx))) throw invalidCode();
      await this.adminRepo.updatePassword(admin.id, passwordHash, tx);
    });
  }

  // ---- Change password (authenticated) -------------------------------------

  async requestChangePassword(adminId: string): Promise<void> {
    const admin = await this.adminRepo.findById(adminId);
    if (!admin) throw AppError.unauthorized();
    const { otpId, code } = await this.otpService.issue(admin.id, 'CHANGE_PASSWORD');
    await this.sendOtp(admin.email, 'CHANGE_PASSWORD', otpId, code);
  }

  /** Returns a fresh token, because the change invalidates the old one. */
  async confirmChangePassword(adminId: string, code: string, newPassword: string): Promise<AuthResult> {
    const otp = await this.otpService.verify(adminId, 'CHANGE_PASSWORD', code);
    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    const admin = await this.adminRepo.transaction(async (tx) => {
      if (!(await this.otpRepo.markUsed(otp.id, tx))) throw invalidCode();
      return this.adminRepo.updatePassword(adminId, passwordHash, tx);
    });
    return this.toResult(admin);
  }

  // ---- Change e-mail (authenticated, OTP goes to the NEW address) -----------

  async requestChangeEmail(adminId: string, newEmail: string): Promise<void> {
    const admin = await this.adminRepo.findById(adminId);
    if (!admin) throw AppError.unauthorized();
    if (admin.email === newEmail) throw AppError.badRequest('New email is the same as the current email');
    if (await this.adminRepo.findByEmail(newEmail)) throw AppError.conflict('Email is already in use');

    const { otpId, code } = await this.otpService.issue(admin.id, 'CHANGE_EMAIL', newEmail);
    await this.sendOtp(newEmail, 'CHANGE_EMAIL', otpId, code);
  }

  async confirmChangeEmail(adminId: string, code: string): Promise<AuthResult> {
    const otp = await this.otpService.verify(adminId, 'CHANGE_EMAIL', code);
    if (!otp.newEmail) throw invalidCode();
    const newEmail = otp.newEmail;

    const admin = await this.adminRepo.transaction(async (tx) => {
      if (!(await this.otpRepo.markUsed(otp.id, tx))) throw invalidCode();
      // A concurrent use of the same address surfaces as a unique violation (mapped to 409).
      return this.adminRepo.updateEmail(adminId, newEmail, tx);
    });
    return this.toResult(admin);
  }
}
