export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapLayout(title: string, bodyHtml: string, footerNote: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f4f5;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:10px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px 18px;border-bottom:1px solid #f4f4f5;">
                <table role="presentation" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="width:26px;height:26px;border-radius:6px;background-color:#111113;text-align:center;vertical-align:middle;">
                      <span style="display:inline-block;width:10px;height:2px;background-color:#3b82f6;border-radius:1px;"></span>
                    </td>
                    <td style="padding-left:10px;font-size:15px;font-weight:600;color:#111113;letter-spacing:-0.01em;">
                      Ghost Request
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px;background-color:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;line-height:1.5;color:#71717a;">
                ${footerNote}
              </td>
            </tr>
          </table>
          <p style="margin:16px 0 0;font-size:11.5px;color:#71717a;">
            Ghost Request &middot; API Observability &amp; Execution Intelligence
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function renderVerificationCodeEmail(params: {
  name: string;
  code: string;
  expiresInMinutes: number;
}): RenderedEmail {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const spacedCode = escapeHtml(params.code.split('').join(' '));
  const minutes = params.expiresInMinutes;

  const subject = `${params.code} is your Ghost Request verification code`;
  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'Use the 6-digit code below to verify your Ghost Request email address:',
    '',
    `    ${params.code}`,
    '',
    `This code expires in ${minutes} minutes.`,
    '',
    'If you did not create a Ghost Request account, you can safely ignore this email.',
  ].join('\n');

  const html = wrapLayout(
    subject,
    `
      <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;letter-spacing:-0.02em;color:#111113;">
        Verify your email address
      </h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Hi ${safeName}, enter the 6-digit verification code below to finish setting up your Ghost Request account.
      </p>
      <div style="margin:0 0 20px;padding:18px 20px;background-color:#fafafa;border:1px solid #e4e4e7;border-radius:8px;text-align:center;">
        <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:28px;font-weight:600;letter-spacing:0.22em;color:#111113;">
          ${spacedCode}
        </span>
      </div>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#52525b;">
        This code expires in <strong>${minutes} minutes</strong> and can only be used once.
      </p>
    `,
    'If you did not request this verification code, you can safely ignore this message.',
  );

  return { subject, text, html };
}

export function renderPasswordResetEmail(params: {
  name: string;
  resetUrl: string;
  expiresInMinutes: number;
}): RenderedEmail {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const safeUrl = escapeHtml(params.resetUrl);
  const minutes = params.expiresInMinutes;

  const subject = 'Reset your Ghost Request password';
  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'We received a request to reset the password for your Ghost Request account.',
    'Open the link below to choose a new password:',
    '',
    params.resetUrl,
    '',
    `This link expires in ${minutes} minutes and can only be used once.`,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const html = wrapLayout(
    subject,
    `
      <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;letter-spacing:-0.02em;color:#111113;">
        Reset your password
      </h1>
      <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Hi ${safeName}, we received a request to reset your Ghost Request password. Click the button below to choose a new one.
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px;">
        <tr>
          <td style="border-radius:6px;background-color:#2563eb;">
            <a href="${safeUrl}" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:500;color:#ffffff;text-decoration:none;border-radius:6px;">
              Reset password
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0 0 8px;font-size:12.5px;line-height:1.5;color:#52525b;">
        Or copy and paste this link into your browser:
      </p>
      <p style="margin:0 0 18px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:12px;line-height:1.5;color:#2563eb;word-break:break-all;">
        ${safeUrl}
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#52525b;">
        This link expires in <strong>${minutes} minutes</strong> and can only be used once.
      </p>
    `,
    'If you did not ask to reset your password, no action is needed and your current password stays unchanged.',
  );

  return { subject, text, html };
}

export function renderPasswordChangedEmail(params: { name: string }): RenderedEmail {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const subject = 'Your Ghost Request password was changed';
  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'Your Ghost Request account password was just reset and all previous active sessions have been signed out.',
    '',
    'If you did not make this change, please contact your workspace administrator immediately.',
  ].join('\n');

  const html = wrapLayout(
    subject,
    `
      <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;letter-spacing:-0.02em;color:#111113;">
        Password updated
      </h1>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Hi ${safeName}, the password for your Ghost Request account was just changed.
      </p>
      <p style="margin:0;font-size:13.5px;line-height:1.6;color:#52525b;">
        For your security, all previous sessions have been signed out. You can sign in again with your new password.
      </p>
    `,
    'If you did not perform this change, reset your password immediately and review your account access.',
  );

  return { subject, text, html };
}

function formatUtcTimestamp(date: Date): string {
  return date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

export function renderAccountDeletionRequestedEmail(params: {
  name: string;
  scheduledDeletionAt: Date;
  recoveryUrl: string;
  graceDays: number;
}): RenderedEmail {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const deadline = formatUtcTimestamp(params.scheduledDeletionAt);
  const safeDeadline = escapeHtml(deadline);
  const safeUrl = escapeHtml(params.recoveryUrl);
  const subject = `Ghost Request account scheduled for deletion on ${deadline}`;

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'We received a request to delete your Ghost Request account.',
    '',
    'What happened immediately:',
    '- All active sessions and refresh tokens were revoked.',
    '- All project API keys were permanently revoked and telemetry ingestion stopped.',
    '',
    `Your account and all associated data are scheduled for permanent deletion on ${deadline} (${params.graceDays} days from now).`,
    '',
    'If you change your mind before that deadline, you can cancel deletion and restore your account here:',
    params.recoveryUrl,
    '',
    'Note: Previously revoked API keys will remain revoked after recovery—you will need to generate new keys.',
  ].join('\n');

  const html = wrapLayout(
    subject,
    `
      <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;letter-spacing:-0.02em;color:#111113;">
        Account scheduled for deletion
      </h1>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Hi ${safeName}, we received a request to delete your Ghost Request account. All active sessions and project API keys have been revoked immediately, and telemetry ingestion has stopped.
      </p>
      <div style="margin:0 0 20px;padding:14px 16px;background-color:#fef2f2;border:1px solid #fecaca;border-radius:8px;font-size:13.5px;color:#991b1b;">
        <strong>Permanent deletion deadline:</strong> ${safeDeadline}
      </div>
      <p style="margin:0 0 20px;font-size:13.5px;line-height:1.6;color:#3f3f46;">
        Changed your mind? You can cancel deletion and keep your projects and history anytime before the deadline. You will need to generate new API keys after recovery.
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 18px;">
        <tr>
          <td style="border-radius:6px;background-color:#2563eb;">
            <a href="${safeUrl}" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:500;color:#ffffff;text-decoration:none;border-radius:6px;">
              Cancel deletion &amp; recover account
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:11.5px;line-height:1.5;color:#2563eb;word-break:break-all;">
        ${safeUrl}
      </p>
    `,
    'If you did not request account deletion, recover your account right away and rotate your credentials.',
  );

  return { subject, text, html };
}

export function renderAccountDeletionReminderEmail(params: {
  name: string;
  windowLabel: '7 days' | '24 hours';
  scheduledDeletionAt: Date;
  recoveryUrl: string;
}): RenderedEmail {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const deadline = formatUtcTimestamp(params.scheduledDeletionAt);
  const safeDeadline = escapeHtml(deadline);
  const safeUrl = escapeHtml(params.recoveryUrl);
  const subject = `Reminder: Ghost Request account deletion in approximately ${params.windowLabel}`;

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    `This is a reminder that your Ghost Request account is scheduled for permanent deletion in approximately ${params.windowLabel} (${deadline}).`,
    '',
    'Once deleted, your account, projects, traces, spans, error groups, alerts, notifications, and feedback will be permanently erased and cannot be recovered.',
    '',
    'To cancel deletion and restore your account, visit:',
    params.recoveryUrl,
    '',
    'Note: Previously revoked API keys will remain revoked even after recovery.',
  ].join('\n');

  const html = wrapLayout(
    subject,
    `
      <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;letter-spacing:-0.02em;color:#111113;">
        Deletion reminder: ${escapeHtml(params.windowLabel)} remaining
      </h1>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Hi ${safeName}, your Ghost Request account is scheduled for permanent deletion in approximately <strong>${escapeHtml(params.windowLabel)}</strong>.
      </p>
      <div style="margin:0 0 20px;padding:14px 16px;background-color:#fffbeb;border:1px solid #fde68a;border-radius:8px;font-size:13.5px;color:#92400e;">
        <strong>Scheduled permanent deletion:</strong> ${safeDeadline}
      </div>
      <p style="margin:0 0 20px;font-size:13.5px;line-height:1.6;color:#3f3f46;">
        After this deadline, all projects, traces, error groups, alerts, notifications, and feedback will be permanently removed. To keep your data, cancel deletion now.
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 18px;">
        <tr>
          <td style="border-radius:6px;background-color:#2563eb;">
            <a href="${safeUrl}" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:500;color:#ffffff;text-decoration:none;border-radius:6px;">
              Cancel deletion
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:11.5px;line-height:1.5;color:#2563eb;word-break:break-all;">
        ${safeUrl}
      </p>
    `,
    'No action is needed if you still want your account permanently deleted.',
  );

  return { subject, text, html };
}

export function renderAccountDeletionCancelledEmail(params: {
  name: string;
  loginUrl: string;
}): RenderedEmail {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const safeUrl = escapeHtml(params.loginUrl);
  const subject = 'Your Ghost Request account deletion has been cancelled';

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'Your pending account deletion request has been cancelled and your Ghost Request account is active again.',
    '',
    'Your existing projects and historical telemetry have been preserved.',
    'Important: Previously revoked API keys remain revoked. Please sign in and generate new API keys to resume telemetry ingestion.',
    '',
    `Sign in here: ${params.loginUrl}`,
  ].join('\n');

  const html = wrapLayout(
    subject,
    `
      <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;letter-spacing:-0.02em;color:#111113;">
        Account restored
      </h1>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Hi ${safeName}, your account deletion request has been cancelled. Your Ghost Request account, projects, and historical data are preserved.
      </p>
      <div style="margin:0 0 20px;padding:14px 16px;background-color:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;font-size:13px;color:#166534;">
        For security, previously revoked API keys remain revoked. After signing in, generate new keys in <strong>API Keys &amp; SDK</strong> to resume ingestion.
      </div>
      <table role="presentation" cellspacing="0" cellpadding="0">
        <tr>
          <td style="border-radius:6px;background-color:#2563eb;">
            <a href="${safeUrl}" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:500;color:#ffffff;text-decoration:none;border-radius:6px;">
              Sign in to Ghost Request
            </a>
          </td>
        </tr>
      </table>
    `,
    'If you did not cancel deletion, sign in and change your password immediately.',
  );

  return { subject, text, html };
}

export function renderAccountPermanentlyDeletedEmail(params: {
  name: string;
}): RenderedEmail {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const subject = 'Your Ghost Request account has been permanently deleted';

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'Your Ghost Request account and all associated projects, API keys, traces, spans, error groups, alerts, notifications, and feedback have been permanently deleted following the 30-day grace period.',
    '',
    'Thank you for trying Ghost Request.',
  ].join('\n');

  const html = wrapLayout(
    subject,
    `
      <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;letter-spacing:-0.02em;color:#111113;">
        Account permanently deleted
      </h1>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Hi ${safeName}, following the end of the 30-day grace period, your Ghost Request account and all associated data have been permanently removed.
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#52525b;">
        This action is final and your data cannot be recovered.
      </p>
    `,
    'You are receiving this final confirmation regarding your deleted Ghost Request account.',
  );

  return { subject, text, html };
}

