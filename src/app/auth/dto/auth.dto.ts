import { z } from 'zod';

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

// bcrypt only uses the first 72 bytes, so longer passwords are rejected instead of truncated.
const newPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((p) => Buffer.byteLength(p) <= 72, 'Password is too long (max 72 bytes)')
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Password must contain a letter and a number');

const otpSchema = z.string().regex(/^\d{6}$/, 'Code must be 6 digits');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  email: emailSchema,
  otp: otpSchema,
  newPassword: newPasswordSchema,
});

export const confirmChangePasswordSchema = z.object({
  otp: otpSchema,
  newPassword: newPasswordSchema,
});

export const requestChangeEmailSchema = z.object({ newEmail: emailSchema });

export const confirmChangeEmailSchema = z.object({ otp: otpSchema });

export type LoginDto = z.infer<typeof loginSchema>;
export type ForgotPasswordDto = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordDto = z.infer<typeof resetPasswordSchema>;
export type ConfirmChangePasswordDto = z.infer<typeof confirmChangePasswordSchema>;
export type RequestChangeEmailDto = z.infer<typeof requestChangeEmailSchema>;
export type ConfirmChangeEmailDto = z.infer<typeof confirmChangeEmailSchema>;
