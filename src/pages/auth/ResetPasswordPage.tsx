import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { PasswordInput } from "../../components/auth/PasswordInput";
import { Button } from "../../components/ui/Button";
import { AuthLayout } from "../../layouts/AuthLayout";
import { ApiClientError, authApi } from "../../services/apiClient";

interface ResetPasswordPageProps {
  token: string;
  onResetComplete: () => void;
  onNavigate: (path: string) => void;
}

export function ResetPasswordPage({
  token,
  onResetComplete,
  onNavigate,
}: ResetPasswordPageProps) {
  const [validating, setValidating] = useState(true);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>(
    {},
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    if (!token || token.trim().length < 20) {
      setTokenError("This password reset link is invalid or incomplete.");
      setValidating(false);
      return;
    }

    setValidating(true);
    setTokenError(null);
    void authApi
      .validateResetToken(token)
      .then((res) => {
        if (!active) return;
        if (!res.valid) {
          if (res.reason === "expired") {
            setTokenError(
              "This password reset link has expired. Please request a new one.",
            );
          } else if (res.reason === "used") {
            setTokenError(
              "This password reset link has already been used. Please request a new one.",
            );
          } else {
            setTokenError("This password reset link is invalid.");
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setTokenError(
          err instanceof ApiClientError
            ? err.message
            : "Unable to validate this password reset link.",
        );
      })
      .finally(() => {
        if (active) setValidating(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const nextErrors: { password?: string; confirm?: string } = {};
    if (password.length < 8) nextErrors.password = "Use at least 8 characters.";
    if (confirm !== password) nextErrors.confirm = "Passwords do not match.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setSubmitError(null);
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);
    try {
      await authApi.resetPassword({ token, password });
      onResetComplete();
      onNavigate("/auth/login?reset=1");
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to reset password. Please request a new reset link.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Choose a new password"
      subtitle="Enter a strong new password for your Ghost Request account."
      onBackToHome={() => onNavigate("/")}
      footer={
        <span>
          Back to{" "}
          <button
            type="button"
            onClick={() => onNavigate("/auth/login")}
            className="font-medium text-accent hover:text-accent-hover cursor-pointer"
          >
            sign in
          </button>
        </span>
      }
    >
      {validating ? (
        <div
          className="flex items-center gap-2.5 py-6 text-[13.5px] text-ink-secondary"
          role="status"
        >
          <Loader2 className="h-4 w-4 animate-spin text-accent" />
          <span>Validating reset link…</span>
        </div>
      ) : tokenError ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-status-err/30 bg-status-err-bg px-3.5 py-3 text-[13px] leading-relaxed text-status-err"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{tokenError}</span>
          </div>
          <Button
            type="button"
            variant="primary"
            className="w-full h-10"
            onClick={() => onNavigate("/auth/forgot-password")}
          >
            Request a new reset link
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <PasswordInput
            label="New password"
            autoComplete="new-password"
            placeholder="Minimum 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.password}
            hint="Resetting your password signs out all existing sessions."
            disabled={isSubmitting}
          />

          <PasswordInput
            label="Confirm new password"
            autoComplete="new-password"
            placeholder="Re-enter new password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            error={errors.confirm}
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

          <div className="pt-1">
            <Button
              type="submit"
              variant="primary"
              className="w-full h-10"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Updating password…" : "Reset password"}
            </Button>
          </div>
        </form>
      )}
    </AuthLayout>
  );
}
