import type { OtpPurpose } from '@prisma/client';

const PURPOSE_TEXT: Record<OtpPurpose, string> = {
  CHANGE_PASSWORD: 'change your password',
  CHANGE_EMAIL: 'confirm your new email address',
  RESET_PASSWORD: 'reset your password',
};

export function otpEmail(purpose: OtpPurpose, code: string, ttlMinutes: number) {
  const action = PURPOSE_TEXT[purpose];
  const subject = 'Your verification code';
  const text =
    `Use this code to ${action}: ${code}\n\n` +
    `It expires in ${ttlMinutes} minutes. If you did not request it, you can ignore this email.`;
  const html =
    `<p>Use this code to ${action}:</p>` +
    `<p style="font-size:24px;font-weight:bold;letter-spacing:4px">${code}</p>` +
    `<p>It expires in ${ttlMinutes} minutes. If you did not request it, you can ignore this email.</p>`;
  return { subject, text, html };
}
