import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Mail, RotateCw } from 'lucide-react';
import { VerificationCodeInput } from '../../components/auth/VerificationCodeInput';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { AuthLayout } from '../../layouts/AuthLayout';
import { ApiClientError, authApi } from '../../services/apiClient';

interface VerifyEmailPageProps {
  initialEmail?: string;
  initialCooldownSeconds?: number;
  emailDeliveryWarning?: boolean;
  onVerify: (email: string, code: string) => Promise<void>;
  onNavigate: (path: string) => void;
}

export function VerifyEmailPage({
  initialEmail = '',
  initialCooldownSeconds = 60,
  emailDeliveryWarning = false,
  onVerify,
  onNavigate,
}: VerifyEmailPageProps) {
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<'idle' | 'verifying' | 'success' | 'error' | 'expired'>(
    'idle',
  );
  const [message, setMessage] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(
    initialEmail && initialCooldownSeconds > 0 ? initialCooldownSeconds : 0,
  );
  const [isResending, setIsResending] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleComplete = useCallback(
    async (submittedCode: string) => {
      const normalizedEmail = email.trim();
      if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        setStatus('error');
        setMessage('Enter the email address you registered with.');
        return;
      }

      setStatus('verifying');
      setMessage(null);
      setResendNotice(null);

      try {
        await onVerify(normalizedEmail, submittedCode);
        setStatus('success');
        setMessage('Email verified. Redirecting to your workspace…');
        window.setTimeout(() => {
          onNavigate('/onboarding');
        }, 650);
      } catch (err) {
        if (err instanceof ApiClientError) {
          if (err.code === 'CODE_EXPIRED' || err.code === 'MAX_ATTEMPTS_EXCEEDED' || err.code === 'CODE_USED') {
            setStatus('expired');
          } else {
            setStatus('error');
          }
          setMessage(err.message);
        } else {
          setStatus('error');
          setMessage('Verification failed. Please try again.');
        }
        // Clear digits on failure so the user can type or paste a fresh code immediately.
        setCode('');
      }
    },
    [email, onVerify, onNavigate],
  );

  const handleResend = async () => {
    const normalizedEmail = email.trim();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setStatus('error');
      setMessage('Enter a valid email address to resend the code.');
      return;
    }

    setIsResending(true);
    setMessage(null);
    setResendNotice(null);
    try {
      const res = await authApi.resendVerification(normalizedEmail);
      setCooldown(res.resendCooldownSeconds || 60);
      setStatus('idle');
      setCode('');
      setResendNotice('A new 6-digit verification code has been sent if your account is unverified.');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.retryAfterSeconds) {
          setCooldown(err.retryAfterSeconds);
        }
        setStatus('error');
        setMessage(err.message);
      } else {
        setStatus('error');
        setMessage('Unable to resend verification code.');
      }
    } finally {
      setIsResending(false);
    }
  };

  return (
    <AuthLayout
      title="Verify your email"
      subtitle={
        initialEmail
          ? `Enter the 6-digit code sent to ${initialEmail}. Verification runs automatically once all 6 digits are entered.`
          : 'Enter your email and the 6-digit verification code sent to your inbox.'
      }
      onBackToHome={() => onNavigate('/')}
      footer={
        <span>
          Already verified?{' '}
          <button
            type="button"
            onClick={() => onNavigate('/auth/login')}
            className="font-medium text-accent hover:text-accent-hover cursor-pointer"
          >
            Back to sign in
          </button>
        </span>
      }
    >
      <div className="space-y-5">
        {emailDeliveryWarning && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-md border border-status-warn/30 bg-status-warn-bg px-3.5 py-2.5 text-[12.5px] leading-relaxed text-status-warn"
          >
            <Mail className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              SMTP email delivery is not configured on this server yet. Configure SMTP settings to receive verification codes by email.
            </span>
          </div>
        )}

        {!initialEmail && (
          <Input
            label="Email address"
            type="email"
            autoComplete="email"
            placeholder="you@company.dev"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={status === 'verifying' || status === 'success'}
          />
        )}

        <div className="space-y-3">
          <VerificationCodeInput
            value={code}
            onChange={(next) => {
              setCode(next);
              if (status === 'error' || status === 'expired') {
                setStatus('idle');
                setMessage(null);
              }
            }}
            onComplete={handleComplete}
            disabled={status === 'verifying'}
            error={status === 'error' || status === 'expired'}
            success={status === 'success'}
            autoFocus={Boolean(initialEmail)}
          />

          <div className="min-h-[22px] text-[12.5px]">
            {status === 'verifying' && (
              <p className="inline-flex items-center gap-2 text-ink-secondary" role="status">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                <span>Verifying code…</span>
              </p>
            )}
            {status === 'success' && (
              <p className="inline-flex items-center gap-2 text-status-ok font-medium" role="status">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{message}</span>
              </p>
            )}
            {(status === 'error' || status === 'expired') && message && (
              <p
                role="alert"
                className="rounded-md border border-status-err/30 bg-status-err-bg px-3 py-2 text-status-err leading-relaxed"
              >
                {message}
              </p>
            )}
            {status === 'idle' && !message && (
              <p className="text-ink-muted">
                You can paste the full 6-digit code into any box.
              </p>
            )}
          </div>
        </div>

        {resendNotice && (
          <div
            role="status"
            className="rounded-md border border-status-ok/30 bg-status-ok-bg px-3.5 py-2.5 text-[12.5px] leading-relaxed text-status-ok"
          >
            {resendNotice}
          </div>
        )}

        <div className="pt-1 flex items-center justify-between gap-3 border-t border-line">
          <span className="text-[12.5px] text-ink-muted">Didn&apos;t receive a code?</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isResending || cooldown > 0 || status === 'success'}
            onClick={() => void handleResend()}
          >
            <RotateCw className={`h-3.5 w-3.5 ${isResending ? 'animate-spin' : ''}`} />
            <span>
              {isResending
                ? 'Sending…'
                : cooldown > 0
                  ? `Resend in ${cooldown}s`
                  : 'Resend code'}
            </span>
          </Button>
        </div>
      </div>
    </AuthLayout>
  );
}
