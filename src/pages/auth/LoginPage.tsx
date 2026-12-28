import { useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { PasswordInput } from '../../components/auth/PasswordInput';
import { SocialAuthButtons } from '../../components/auth/SocialAuthButtons';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { AuthLayout } from '../../layouts/AuthLayout';
import { ApiClientError } from '../../services/apiClient';

interface LoginPageProps {
  resetSuccess?: boolean;
  onLogin: (email: string, password: string) => Promise<void>;
  onOAuthSuccess: () => Promise<void>;
  onNavigate: (path: string) => void;
}

export function LoginPage({
  resetSuccess = false,
  onLogin,
  onOAuthSuccess,
  onNavigate,
}: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<{
    email?: string;
    scheduledDeletionAt?: string;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const nextErrors: { email?: string; password?: string } = {};
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      nextErrors.email = 'Enter a valid email address.';
    }
    if (password.length < 1) {
      nextErrors.password = 'Enter your password.';
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setSubmitError(null);
      setUnverifiedEmail(null);
      setPendingDeletion(null);
      return;
    }

    setSubmitError(null);
    setUnverifiedEmail(null);
    setPendingDeletion(null);
    setIsSubmitting(true);
    try {
      await onLogin(email.trim(), password);
      onNavigate('/overview');
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.code === 'EMAIL_NOT_VERIFIED') {
          setUnverifiedEmail(error.email || email.trim());
        } else if (error.code === 'ACCOUNT_PENDING_DELETION') {
          setPendingDeletion({
            email: error.email || email.trim(),
            scheduledDeletionAt: error.scheduledDeletionAt,
          });
        }
        setSubmitError(error.message);
      } else {
        setSubmitError('Sign-in failed. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Access your Ghost Request projects, traces, and API keys."
      onBackToHome={() => onNavigate('/')}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            New to Ghost Request?{' '}
            <button
              type="button"
              onClick={() => onNavigate('/auth/register')}
              className="font-medium text-accent hover:text-accent-hover cursor-pointer"
            >
              Create an account
            </button>
          </span>
          <button
            type="button"
            onClick={() => onNavigate('/docs')}
            className="text-[12.5px] text-ink-secondary hover:text-ink cursor-pointer"
          >
            Documentation
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {resetSuccess && !submitError && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-md border border-status-ok/30 bg-status-ok-bg px-3.5 py-2.5 text-[12.5px] leading-relaxed text-status-ok"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>Your password has been updated. Sign in with your new password.</span>
          </div>
        )}

        <SocialAuthButtons
          mode="login"
          disabled={isSubmitting}
          onSuccess={async () => {
            await onOAuthSuccess();
            onNavigate('/overview');
          }}
          onError={(msg, meta) => {
            setUnverifiedEmail(null);
            if (meta?.code === 'ACCOUNT_PENDING_DELETION') {
              setPendingDeletion({ scheduledDeletionAt: meta.scheduledDeletionAt });
            } else {
              setPendingDeletion(null);
            }
            setSubmitError(msg || null);
          }}
        />

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Input
            label="Email address"
            type="email"
            autoComplete="email"
            placeholder="you@company.dev"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.email}
            disabled={isSubmitting}
          />

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="login-password" className="text-[13px] font-medium text-ink">
                Password
              </label>
              <button
                type="button"
                onClick={() => onNavigate('/auth/forgot-password')}
                className="text-[12px] font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
              >
                Forgot password?
              </button>
            </div>
            <PasswordInput
              id="login-password"
              autoComplete="current-password"
              placeholder="Your account password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={errors.password}
              disabled={isSubmitting}
            />
          </div>

          {submitError && (
            <div
              role="alert"
              className="rounded-md border border-status-err/30 bg-status-err-bg px-3.5 py-2.5 text-[12.5px] leading-relaxed text-status-err space-y-2"
            >
              <p>{submitError}</p>
              {unverifiedEmail && (
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(`/auth/verify-email?email=${encodeURIComponent(unverifiedEmail)}`)
                  }
                  className="font-medium underline underline-offset-2 hover:opacity-85 cursor-pointer"
                >
                  Enter verification code
                </button>
              )}
              {pendingDeletion && (
                <button
                  type="button"
                  onClick={() => {
                    const params = new URLSearchParams();
                    if (pendingDeletion.email) params.set('email', pendingDeletion.email);
                    if (pendingDeletion.scheduledDeletionAt) {
                      params.set('scheduled', pendingDeletion.scheduledDeletionAt);
                    }
                    const qs = params.toString();
                    onNavigate(`/account/recover${qs ? `?${qs}` : ''}`);
                  }}
                  className="font-medium underline underline-offset-2 hover:opacity-85 cursor-pointer"
                >
                  Cancel deletion &amp; recover account
                </button>
              )}
            </div>
          )}

          <div className="pt-1">
            <Button
              type="submit"
              variant="primary"
              className="w-full h-10"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Signing in…' : 'Sign in'}
            </Button>
          </div>
        </form>
      </div>
    </AuthLayout>
  );
}
