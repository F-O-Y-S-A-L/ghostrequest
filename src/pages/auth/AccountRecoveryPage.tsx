import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from "lucide-react";
import { PasswordInput } from "../../components/auth/PasswordInput";
import { SocialAuthButtons } from "../../components/auth/SocialAuthButtons";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { AuthLayout } from "../../layouts/AuthLayout";
import {
  ApiClientError,
  accountDeletionApi,
  type AuthProviderKind,
} from "../../services/apiClient";

interface AccountRecoveryPageProps {
  mode: "pending" | "recover";
  initialEmail?: string;
  initialScheduledAt?: string;
  revokedKeysCount?: number;
  recoveryToken?: string;
  onRecovered: (message: string) => void;
  onNavigate: (path: string) => void;
}

function formatUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, " UTC");
}

function formatCountdown(
  targetIso: string,
  nowMs: number,
): { label: string; expired: boolean } {
  const targetMs = new Date(targetIso).getTime();
  if (!Number.isFinite(targetMs)) {
    return { label: "—", expired: false };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { label: "Deadline passed", expired: true };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return {
    label: `${days}d ${hours}h ${minutes}m ${seconds}s`,
    expired: false,
  };
}

export function AccountRecoveryPage({
  mode,
  initialEmail = "",
  initialScheduledAt = "",
  revokedKeysCount,
  recoveryToken = "",
  onRecovered,
  onNavigate,
}: AccountRecoveryPageProps) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [scheduledAt, setScheduledAt] = useState(initialScheduledAt);
  const [emailHint, setEmailHint] = useState("");
  const [authProviders, setAuthProviders] = useState<AuthProviderKind[] | null>(
    null,
  );
  const [tokenState, setTokenState] = useState<
    | "idle"
    | "checking"
    | "valid"
    | "invalid"
    | "used"
    | "expired"
    | "not_pending"
    | "deadline_passed"
  >(recoveryToken ? "checking" : "idle");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!recoveryToken) {
      setTokenState("idle");
      return;
    }
    let cancelled = false;
    setTokenState("checking");
    setError(null);
    void accountDeletionApi
      .validateRecoveryToken(recoveryToken)
      .then((res) => {
        if (cancelled) return;
        if (res.valid === true) {
          setTokenState("valid");
          setEmailHint(res.emailHint);
          setAuthProviders(res.authProviders);
          if (res.scheduledDeletionAt) setScheduledAt(res.scheduledDeletionAt);
        } else {
          setTokenState(res.reason);
          if (res.scheduledDeletionAt) setScheduledAt(res.scheduledDeletionAt);
        }
      })
      .catch(() => {
        if (!cancelled) setTokenState("invalid");
      });
    return () => {
      cancelled = true;
    };
  }, [recoveryToken]);

  const countdown = useMemo(
    () => (scheduledAt ? formatCountdown(scheduledAt, nowMs) : null),
    [scheduledAt, nowMs],
  );

  const oauthProviders = useMemo(() => {
    if (!authProviders) return ["google", "github"] as ("google" | "github")[];
    return authProviders.filter(
      (p): p is "google" | "github" => p === "google" || p === "github",
    );
  }, [authProviders]);

  const showPasswordForm = !authProviders || authProviders.includes("password");
  const showOAuthButtons = oauthProviders.length > 0;

  const handlePasswordCancel = async (e: FormEvent) => {
    e.preventDefault();
    if (!recoveryToken && !email.trim()) {
      setError("Enter your account email address.");
      return;
    }
    if (!password) {
      setError("Enter your current password to verify your identity.");
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await accountDeletionApi.cancelDeletion({
        cancelToken: recoveryToken || undefined,
        email: recoveryToken ? undefined : email.trim(),
        password,
      });
      setSuccessMessage(res.message);
      onRecovered(res.message);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to cancel account deletion. Please verify your details and try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOAuthReauthSuccess = async (reauthToken: string) => {
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await accountDeletionApi.cancelDeletion({
        reauthToken,
        cancelToken: recoveryToken || undefined,
      });
      setSuccessMessage(res.message);
      onRecovered(res.message);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to cancel deletion after OAuth verification.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const title =
    mode === "pending"
      ? "Account scheduled for deletion"
      : "Cancel account deletion";
  const subtitle =
    mode === "pending"
      ? "Your sessions and API keys were revoked immediately. You can still recover your account before the permanent deletion deadline."
      : "Verify your identity to cancel deletion and restore your Ghost Request workspace.";

  const tokenBlocked =
    tokenState === "invalid" ||
    tokenState === "used" ||
    tokenState === "expired" ||
    tokenState === "deadline_passed" ||
    tokenState === "not_pending";

  return (
    <AuthLayout
      title={title}
      subtitle={subtitle}
      onBackToHome={() => onNavigate("/")}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onNavigate("/auth/login")}
            className="font-medium text-accent hover:text-accent-hover cursor-pointer"
          >
            Back to sign in
          </button>
          <button
            type="button"
            onClick={() => onNavigate("/docs?section=privacy")}
            className="text-[12.5px] text-ink-secondary hover:text-ink cursor-pointer"
          >
            Deletion policy
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {successMessage ? (
          <div className="space-y-4">
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-md border border-status-ok/30 bg-status-ok-bg px-3.5 py-3 text-[13px] leading-relaxed text-status-ok"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{successMessage}</span>
            </div>
            <p className="text-[12.5px] text-ink-secondary leading-relaxed">
              For security, previously revoked API keys stay revoked. After
              signing in, open{" "}
              <span className="font-medium text-ink">API Keys &amp; SDK</span>{" "}
              to generate new keys.
            </p>
            <Button
              variant="primary"
              className="w-full h-10"
              onClick={() => onNavigate("/auth/login")}
            >
              Sign in to Ghost Request
            </Button>
          </div>
        ) : (
          <>
            {scheduledAt && (
              <div className="rounded-md border border-status-warn/30 bg-status-warn-bg px-3.5 py-3 space-y-1.5">
                <div className="flex items-center gap-2 text-[12.5px] font-medium text-status-warn">
                  <Clock className="h-4 w-4 shrink-0" />
                  <span>Permanent deletion deadline</span>
                </div>
                <p className="font-mono text-[12.5px] text-ink tabular-nums">
                  {formatUtc(scheduledAt)}
                </p>
                {countdown && (
                  <p className="text-[12px] text-ink-secondary tabular-nums">
                    Time remaining:{" "}
                    <span className="font-mono font-medium text-ink">
                      {countdown.label}
                    </span>
                  </p>
                )}
              </div>
            )}

            {mode === "pending" && (
              <div className="flex items-start gap-2.5 rounded-md border border-line bg-canvas px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-secondary">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-status-err" />
                <div>
                  <p className="font-medium text-ink">
                    Immediate security actions completed
                  </p>
                  <p className="mt-0.5">
                    All active sessions were signed out and{" "}
                    {typeof revokedKeysCount === "number" &&
                    Number.isFinite(revokedKeysCount)
                      ? `${revokedKeysCount} API key(s)`
                      : "all project API keys"}{" "}
                    were permanently revoked. Telemetry ingestion has stopped.
                  </p>
                </div>
              </div>
            )}

            {tokenState === "checking" && (
              <p className="text-[13px] text-ink-muted">
                Validating recovery link…
              </p>
            )}

            {tokenBlocked && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-md border border-status-err/30 bg-status-err-bg px-3.5 py-3 text-[12.5px] leading-relaxed text-status-err"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  {tokenState === "not_pending" && (
                    <span>
                      This account is already active and not scheduled for
                      deletion.
                    </span>
                  )}
                  {tokenState === "deadline_passed" && (
                    <span>
                      The 30-day recovery window has passed. This account can no
                      longer be restored.
                    </span>
                  )}
                  {(tokenState === "used" ||
                    tokenState === "expired" ||
                    tokenState === "invalid") && (
                    <span>
                      This recovery link is {tokenState}. You can still cancel
                      deletion below using your email and password or connected
                      OAuth account if the deadline has not passed.
                    </span>
                  )}
                </div>
              </div>
            )}

            {!countdown?.expired &&
              tokenState !== "not_pending" &&
              tokenState !== "deadline_passed" && (
                <div className="space-y-4">
                  {emailHint && tokenState === "valid" && (
                    <p className="text-[12.5px] text-ink-secondary">
                      Recovering account{" "}
                      <span className="font-mono text-ink">{emailHint}</span>.
                      Verify your identity to cancel deletion.
                    </p>
                  )}

                  {showOAuthButtons && (
                    <div className="space-y-2">
                      <p className="text-[12.5px] font-medium text-ink-secondary">
                        Verify with your connected provider
                      </p>
                      <SocialAuthButtons
                        mode="reauth_cancel"
                        providers={oauthProviders}
                        disabled={isSubmitting}
                        hideDivider
                        onReauthSuccess={handleOAuthReauthSuccess}
                        onError={(msg) => setError(msg || null)}
                      />
                    </div>
                  )}

                  {showOAuthButtons && showPasswordForm && (
                    <div
                      className="relative flex items-center"
                      aria-hidden="true"
                    >
                      <div className="flex-1 border-t border-line" />
                      <span className="px-3 text-[12px] text-ink-muted">
                        or verify with password
                      </span>
                      <div className="flex-1 border-t border-line" />
                    </div>
                  )}

                  {showPasswordForm && (
                    <form
                      onSubmit={handlePasswordCancel}
                      className="space-y-3.5"
                      noValidate
                    >
                      {!recoveryToken && (
                        <Input
                          label="Account email"
                          type="email"
                          autoComplete="email"
                          placeholder="you@company.dev"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          disabled={isSubmitting}
                        />
                      )}
                      <PasswordInput
                        id="recovery-password"
                        label="Password"
                        autoComplete="current-password"
                        placeholder="Enter your account password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        disabled={isSubmitting}
                      />
                      <Button
                        type="submit"
                        variant="primary"
                        className="w-full h-10"
                        disabled={isSubmitting}
                      >
                        {isSubmitting
                          ? "Restoring account…"
                          : "Cancel deletion & restore account"}
                      </Button>
                    </form>
                  )}

                  {error && (
                    <div
                      role="alert"
                      className="rounded-md border border-status-err/30 bg-status-err-bg px-3.5 py-2.5 text-[12.5px] leading-relaxed text-status-err"
                    >
                      {error}
                    </div>
                  )}

                  <p className="text-[12px] text-ink-muted leading-relaxed">
                    After cancelling deletion, you will need to sign in again.
                    Previously revoked API keys will remain revoked.
                  </p>
                </div>
              )}
          </>
        )}
      </div>
    </AuthLayout>
  );
}
