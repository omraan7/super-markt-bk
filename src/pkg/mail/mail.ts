import nodemailer, { type Transporter } from 'nodemailer';
import { injectable } from 'tsyringe';
import { env } from '../../lib/config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

@injectable()
export class MailService {
  private readonly transporter: Transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
    // Fail fast instead of hanging until the serverless function times out.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({ from: env.SMTP_FROM, ...message });
  }
}
