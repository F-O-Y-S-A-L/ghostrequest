import { useState, type FormEvent } from 'react';
import { PasswordInput } from '../../components/auth/PasswordInput';
import { SocialAuthButtons } from '../../components/auth/SocialAuthButtons';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { AuthLayout } from '../../layouts/AuthLayout';
import { ApiClientError, type RegistrationResponse } from '../../services/apiClient';

interface RegisterPageProps {
  onRegister: (input: {
    name: string;
    email: string;
    password: string;
    organization?: string;
  }) => Promise<RegistrationResponse>;
  onOAuthSuccess: () => Promise<void>;
  onNavigate: (path: string) => void;
}

export function RegisterPage({
  onRegister,
  onOAuthSuccess,
  onNavigate,
}: RegisterPageProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [organization, setOrganization] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (name.trim().length < 2) next.name = 'Enter your full name.';
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      next.email = 'Enter a valid email address.';
    }
    if (password.length < 8) next.password = 'Use at least 8 characters.';
    if (confirm !== password) next.confirm = 'Passwords do not match.';

    setErrors(next);
    if (Object.keys(next).length > 0) {
      setSubmitError(null);
      setUnverifiedEmail(null);
      return;
    }

    setSubmitError(null);
    setUnverifiedEmail(null);
    setIsSubmitting(true);
    try {
      const res = await onRegister({
        name: name.trim(),
        email: email.trim(),
        password,
        organization: organization.trim() || undefined,
      });
      const params = new URLSearchParams({
        email: res.email,
        cooldown: String(res.resendCooldownSeconds),
        sent: res.emailSent ? '1' : '0',
      });
      onNavigate(`/auth/verify-email?${params.toString()}`);
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.code === 'EMAIL_NOT_VERIFIED') {
          setUnverifiedEmail(error.email || email.trim());
        }
        setSubmitError(error.message);
      } else {
        setSubmitError('Registration failed. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Create account"
      subtitle="Set up your developer workspace for Node.js request visibility."
      onBackToHome={() => onNavigate('/')}
      footer={
        <span>
          Already have an account?{' '}
          <button
            type="button"
            onClick={() => onNavigate('/auth/login')}
            className="font-medium text-accent hover:text-accent-hover cursor-pointer"
          >
            Sign in
          </button>
        </span>
      }
    >
      <div className="space-y-5">
        <SocialAuthButtons
          mode="register"
          disabled={isSubmitting}
          onSuccess={async () => {
            await onOAuthSuccess();
            onNavigate('/onboarding');
          }}
          onError={(msg) => {
            setUnverifiedEmail(null);
            setSubmitError(msg || null);
          }}
        />

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Input
            label="Full name"
            type="text"
            autoComplete="name"
            placeholder="Jordan Lee"
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={errors.name}
            disabled={isSubmitting}
          />

          <Input
            label="Work email"
            type="email"
            autoComplete="email"
            placeholder="you@company.dev"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.email}
            disabled={isSubmitting}
          />

          <Input
            label="Organization (optional)"
            type="text"
            autoComplete="organization"
            placeholder="Northline Labs"
            value={organization}
            onChange={(e) => setOrganization(e.target.value)}
            disabled={isSubmitting}
          />

          <PasswordInput
            label="Password"
            autoComplete="new-password"
            placeholder="Minimum 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.password}
            hint="Use at least 8 characters with a mix of letters, numbers, or symbols."
            disabled={isSubmitting}
          />

          <PasswordInput
            label="Confirm password"
            autoComplete="new-password"
            placeholder="Re-enter password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            error={errors.confirm}
            disabled={isSubmitting}
          />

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
                  Verify your email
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
              {isSubmitting ? 'Creating account…' : 'Create account'}
            </Button>
          </div>
        </form>
      </div>
    </AuthLayout>
  );
}
