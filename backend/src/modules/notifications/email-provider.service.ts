import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { AppConfig } from '../../config/app.config.js';

export interface EmailSendRequest {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSendResult {
  configured: boolean;
  sent: boolean;
  skipped: boolean;
  messageId?: string;
  error?: string;
}

@Injectable()
export class EmailProviderService {
  private readonly logger = new Logger(EmailProviderService.name);
  private readonly config: AppConfig;
  private transporter: nodemailer.Transporter | null = null;

  constructor(private readonly configService: ConfigService) {
    this.config = this.configService.getOrThrow<AppConfig>('app');
    if (this.config.smtpHost) {
      this.transporter = nodemailer.createTransport({
        host: this.config.smtpHost,
        port: this.config.smtpPort,
        secure: this.config.smtpSecure,
        auth:
          this.config.smtpUser && this.config.smtpPass
            ? {
                user: this.config.smtpUser,
                pass: this.config.smtpPass,
              }
            : undefined,
      });
    }
  }

  isConfigured(): boolean {
    return Boolean(this.transporter && this.config.smtpHost);
  }

  async sendEmail(request: EmailSendRequest): Promise<EmailSendResult> {
    if (!this.transporter || !this.config.smtpHost) {
      return {
        configured: false,
        sent: false,
        skipped: true,
        error: 'SMTP is not configured on this server.',
      };
    }

    try {
      const info = await this.transporter.sendMail({
        from: this.config.smtpFrom,
        to: request.to,
        subject: request.subject,
        text: request.text,
        html: request.html,
      });
      return {
        configured: true,
        sent: true,
        skipped: false,
        messageId: info.messageId,
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unknown SMTP delivery error';
      // Never log SMTP credentials or message bodies containing sensitive payloads.
      this.logger.warn(`Email delivery failed for recipient host: ${message}`);
      return {
        configured: true,
        sent: false,
        skipped: false,
        error: message,
      };
    }
  }
}
