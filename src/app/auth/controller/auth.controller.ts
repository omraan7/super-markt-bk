import type { Request, Response } from 'express';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { requireAdminId } from '../../../lib/middleware/auth.middleware.js';
import { authResponse, clearAuthCookie, setAuthCookie } from '../../../lib/utils/cookie.js';
import { sendSuccess } from '../../../lib/utils/response.js';
import type { AuthService } from '../service/auth.service.js';
import type {
  ConfirmChangeEmailDto,
  ConfirmChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RequestChangeEmailDto,
  ResetPasswordDto,
} from '../dto/auth.dto.js';

const GENERIC_OTP_MESSAGE = 'If the account exists, a verification code has been sent';

@injectable()
export class AuthController {
  constructor(@inject(TOKENS.AuthService) private readonly service: AuthService) {}

  login = async (req: Request, res: Response) => {
    const { email, password } = req.body as LoginDto;
    const result = await this.service.login(email, password);
    setAuthCookie(res, result.token); // browser clients use this httpOnly cookie
    sendSuccess(res, authResponse(req, result));
  };

  logout = async (_req: Request, res: Response) => {
    clearAuthCookie(res);
    sendSuccess(res, { message: 'Logged out' });
  };

  me = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.getMe(requireAdminId(req)));
  };

  forgotPassword = async (req: Request, res: Response) => {
    await this.service.forgotPassword((req.body as ForgotPasswordDto).email);
    sendSuccess(res, { message: GENERIC_OTP_MESSAGE });
  };

  resetPassword = async (req: Request, res: Response) => {
    const { email, otp, newPassword } = req.body as ResetPasswordDto;
    await this.service.resetPassword(email, otp, newPassword);
    clearAuthCookie(res); // all tokens were revoked
    sendSuccess(res, { message: 'Password has been reset' });
  };

  requestChangePassword = async (req: Request, res: Response) => {
    await this.service.requestChangePassword(requireAdminId(req));
    sendSuccess(res, { message: 'A verification code has been sent to your email' });
  };

  confirmChangePassword = async (req: Request, res: Response) => {
    const { otp, newPassword } = req.body as ConfirmChangePasswordDto;
    const result = await this.service.confirmChangePassword(requireAdminId(req), otp, newPassword);
    setAuthCookie(res, result.token); // the old token is no longer valid
    sendSuccess(res, authResponse(req, result));
  };

  requestChangeEmail = async (req: Request, res: Response) => {
    await this.service.requestChangeEmail(requireAdminId(req), (req.body as RequestChangeEmailDto).newEmail);
    sendSuccess(res, { message: 'A verification code has been sent to the new email address' });
  };

  confirmChangeEmail = async (req: Request, res: Response) => {
    const result = await this.service.confirmChangeEmail(requireAdminId(req), (req.body as ConfirmChangeEmailDto).otp);
    setAuthCookie(res, result.token);
    sendSuccess(res, authResponse(req, result));
  };
}
