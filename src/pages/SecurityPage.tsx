import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Select } from '../components/ui/Input';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiClientError } from '../services/apiClient';
import {
  securityApi,
  type SecurityFindingStatus,
  type SecurityFindingView,
} from '../services/phase7Api';
import type { Project } from '../types';
import { formatTimestamp } from '../utils/format';

interface SecurityPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

export function SecurityPage({
  isAuthenticated,
  activeProject,
  timezone,
  onNotify,
  onNavigate,
}: SecurityPageProps) {
  const [findings, setFindings] = useState<SecurityFindingView[]>([]);
  const [summary, setSummary] = useState({ open: 0, investigating: 0, critical: 0, high: 0 });
  const [disclaimer, setDisclaimer] = useState('');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isAuthenticated || !activeProject) return;
    setError(null);
    try {
      const res = await securityApi.list(activeProject.id);
      setFindings(res.items);
      setSummary(res.summary);
      setDisclaimer(res.disclaimer);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load security findings.');
    }
  }, [isAuthenticated, activeProject]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleScan = async () => {
    if (!activeProject) return;
    setScanning(true);
    try {
      const res = await securityApi.analyze(activeProject.id, 24);
      await load();
      onNotify(
        'Telemetry scan complete',
        `Scanned ${res.scannedTraces} traces and ${res.scannedLogs} logs; ${res.findingsCreatedOrUpdated} signal(s) updated.`,
        'success',
      );
    } catch (err) {
      onNotify('Scan failed', err instanceof ApiClientError ? err.message : 'Unable to scan telemetry.', 'error');
    } finally {
      setScanning(false);
    }
  };

  if (!isAuthenticated || !activeProject) {
    return (
      <div className="space-y-6">
        <PageHeader title="Security Intelligence" description="Evidence-based anomaly detection derived from collected telemetry." />
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" />}
          title={!isAuthenticated ? 'Sign in to inspect security signals' : 'Select a project first'}
          description="Detect auth failure spikes, rate-limit bursts, abnormal volume, and potential secret exposure in logs."
          action={<Button onClick={() => onNavigate(!isAuthenticated ? '/auth/login' : '/projects')}>{!isAuthenticated ? 'Sign in' : 'Projects'}</Button>}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security Intelligence"
        description="Evidence-based security signals from collected traces and logs (with redacted excerpts)."
        actions={
          <Button onClick={() => void handleScan()} disabled={scanning}>
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning…' : 'Scan last 24h'}
          </Button>
        }
      />

      {disclaimer && (
        <div className="rounded-md border border-line bg-surface px-4 py-2.5 text-[12.5px] text-ink-muted">
          {disclaimer}
        </div>
      )}

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[12px] text-ink-muted">Open</p><p className="mt-1 text-[20px] font-mono text-ink">{summary.open}</p></div>
        <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[12px] text-ink-muted">Investigating</p><p className="mt-1 text-[20px] font-mono text-status-warn">{summary.investigating}</p></div>
        <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[12px] text-ink-muted">Critical active</p><p className="mt-1 text-[20px] font-mono text-status-err">{summary.critical}</p></div>
        <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[12px] text-ink-muted">High active</p><p className="mt-1 text-[20px] font-mono text-status-warn">{summary.high}</p></div>
      </div>

      {findings.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" />}
          title="No security findings"
          description="Run a telemetry scan to check recent traces and logs for authentication spikes, rate-limit bursts, abnormal volume, or credential patterns."
          action={<Button onClick={() => void handleScan()}>Run telemetry scan</Button>}
        />
      ) : (
        <div className="space-y-3">
          {findings.map((f) => (
            <div key={f.id} className="rounded-lg border border-line bg-surface p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className={`font-mono text-[11.5px] uppercase ${f.severity === 'critical' ? 'text-status-err' : f.severity === 'high' ? 'text-status-warn' : 'text-ink-muted'}`}>
                      {f.severity}
                    </span>
                    <h3 className="text-[14.5px] font-medium text-ink">{f.title}</h3>
                  </div>
                  <p className="text-[13px] text-ink-secondary mt-1">{f.description}</p>
                  <p className="text-[12px] text-ink-muted mt-1.5 font-mono">
                    {f.affectedServices.join(', ') || 'unknown'} · seen {f.occurrenceCount}× · last {formatTimestamp(f.lastDetectedAt, timezone)}
                  </p>
                </div>
                <Select
                  value={f.status}
                  onChange={async (e) => {
                    await securityApi.updateStatus(
                      activeProject.id,
                      f.id,
                      e.target.value as SecurityFindingStatus,
                    );
                    await load();
                    onNotify('Status updated');
                  }}
                  className="h-8 text-[12px]"
                >
                  <option value="open">Open</option>
                  <option value="investigating">Investigating</option>
                  <option value="resolved">Resolved</option>
                  <option value="ignored">Ignored</option>
                </Select>
              </div>
              {f.evidence && (
                <pre className="rounded-md border border-line bg-canvas p-3 text-[11.5px] font-mono text-ink-secondary overflow-x-auto">
                  {JSON.stringify(f.evidence, null, 2)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
