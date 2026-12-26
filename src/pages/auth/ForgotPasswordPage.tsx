import { useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { AuthLayout } from '../../layouts/AuthLayout';
import { ApiClientError, authApi } from '../../services/apiClient';

interface ForgotPasswordPageProps {
  onNavigate: (path: string) => void;
}

export function ForgotPasswordPage({ onNavigate }: ForgotPasswordPageProps) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Enter a valid email address.');
      setSubmitError(null);
      return;
    }

    setError(undefined);
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      await authApi.forgotPassword(trimmed);
      setSubmitted(true);
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to process your request. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Reset password"
      subtitle={
        submitted
          ? 'Check your inbox for a secure password reset link.'
          : 'Enter your email address and we will send you a password reset link.'
      }
      onBackToHome={() => onNavigate('/')}
      footer={
        <span>
          Remembered your password?{' '}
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
      {submitted ? (
        <div className="space-y-5">
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-md border border-status-ok/30 bg-status-ok-bg px-3.5 py-3 text-[13px] leading-relaxed text-status-ok"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">Reset link requested</p>
              <p className="mt-1 opacity-90">
                If an account exists for <span className="font-mono">{email.trim()}</span>, we sent a
                single-use link that expires in 30 minutes.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="secondary"
              className="w-full h-10"
              onClick={() => {
                setSubmitted(false);
                setSubmitError(null);
              }}
            >
              Try another email address
            </Button>
            <Button
              type="button"
              variant="primary"
              className="w-full h-10"
              onClick={() => onNavigate('/auth/login')}
            >
              Back to sign in
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Input
            label="Email address"
            type="email"
            autoComplete="email"
            placeholder="you@company.dev"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={error}
            disabled={isSubmitting}
          />

          {submitError && (
            <div
              role="alert"
              className="rounded-md border border-status-err/30 bg-status-err-bg px-3.5 py-2.5 text-[12.5px] leading-relaxed text-status-err"
            >
              {submitError}
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            className="w-full h-10"
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Sending reset link…' : 'Send reset link'}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
