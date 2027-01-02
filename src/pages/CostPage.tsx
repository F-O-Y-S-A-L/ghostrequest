import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Coins, Plus, Trash2 } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiClientError } from '../services/apiClient';
import { costsApi, type CostSummaryResponse } from '../services/phase7Api';
import type { Project } from '../types';

interface CostPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

export function CostPage({ isAuthenticated, activeProject, onNotify, onNavigate }: CostPageProps) {
  const [data, setData] = useState<CostSummaryResponse | null>(null);
  const [days, setDays] = useState(30);
  const [error, setError] = useState<string | null>(null);
  const [pricingOpen, setPricingOpen] = useState(false);

  const [provider, setProvider] = useState('gemini');
  const [model, setModel] = useState('');
  const [inputRate, setInputRate] = useState('0');
  const [outputRate, setOutputRate] = useState('0');
  const [sourceLabel, setSourceLabel] = useState('Configured rate card');

  const load = useCallback(async () => {
    if (!isAuthenticated || !activeProject) return;
    setError(null);
    try {
      const res = await costsApi.summary(activeProject.id, days);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load cost data.');
    }
  }, [isAuthenticated, activeProject, days]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSavePricing = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !model.trim()) return;
    try {
      await costsApi.upsertPricing(activeProject.id, {
        provider: provider.trim(),
        model: model.trim(),
        inputUsdPerMillion: Number.parseFloat(inputRate) || 0,
        outputUsdPerMillion: Number.parseFloat(outputRate) || 0,
        sourceLabel: sourceLabel.trim() || undefined,
      });
      setPricingOpen(false);
      setModel('');
      await load();
      onNotify('Pricing rate saved', 'Estimates now use your explicit rate card.', 'success');
    } catch (err) {
      onNotify('Save failed', err instanceof ApiClientError ? err.message : 'Unable to save pricing.', 'error');
    }
  };

  if (!isAuthenticated || !activeProject) {
    return (
      <div className="space-y-6">
        <PageHeader title="Cost Intelligence" description="Real AI token usage with strict separation of billed vs configured estimated costs." />
        <EmptyState
          icon={<Coins className="h-5 w-5" />}
          title={!isAuthenticated ? 'Sign in to inspect AI costs' : 'Select a project first'}
          description="Ghost Request aggregates real token records from AI investigations and ingested usage events."
          action={<Button onClick={() => onNavigate(!isAuthenticated ? '/auth/login' : '/projects')}>{!isAuthenticated ? 'Sign in' : 'Projects'}</Button>}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cost Intelligence"
        description="Tracks real AI provider/model token counts. Estimates appear only when you configure an explicit rate card."
        actions={
          <div className="flex items-center gap-2">
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink"
            >
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
            </select>
            <Button onClick={() => setPricingOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add rate card
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <>
          {data.warnings.length > 0 && (
            <div className="rounded-lg border border-status-warn/40 bg-status-warn/10 p-4 text-[13px] text-ink space-y-1">
              {data.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="rounded-lg border border-line bg-surface p-4">
              <p className="text-[12px] text-ink-muted">Total tokens ({data.windowDays}d)</p>
              <p className="mt-1 text-[20px] font-mono text-ink">{data.totalTokens.toLocaleString()}</p>
            </div>
            <div className="rounded-lg border border-line bg-surface p-4">
              <p className="text-[12px] text-ink-muted">Actual billed cost</p>
              <p className="mt-1 text-[20px] font-mono text-ink">
                {data.actualCostUsd !== null ? `$${data.actualCostUsd.toFixed(4)}` : 'Not reported'}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-surface p-4">
              <p className="text-[12px] text-ink-muted">Estimated cost (configured rates)</p>
              <p className="mt-1 text-[20px] font-mono text-ink">
                {data.estimatedCostUsd !== null ? `$${data.estimatedCostUsd.toFixed(4)}` : 'No rates set'}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-surface p-4">
              <p className="text-[12px] text-ink-muted">Unpriced tokens</p>
              <p className="mt-1 text-[20px] font-mono text-ink-muted">{data.unpricedTokens.toLocaleString()}</p>
            </div>
          </div>

          {!data.hasData ? (
            <EmptyState
              icon={<Coins className="h-5 w-5" />}
              title="No AI usage recorded yet"
              description="Run an AI Root Cause Investigation on an issue or POST real usage records to /api/v1/projects/:projectId/costs/usage."
            />
          ) : (
            <div className="rounded-lg border border-line bg-surface overflow-hidden">
              <div className="px-4 py-3 border-b border-line"><h3 className="text-[13.5px] font-medium text-ink">Breakdown by provider & model</h3></div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-line text-[12px] text-ink-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Provider / Model</th>
                      <th className="px-4 py-2.5 font-medium">Requests</th>
                      <th className="px-4 py-2.5 font-medium">Input / Output</th>
                      <th className="px-4 py-2.5 font-medium">Actual</th>
                      <th className="px-4 py-2.5 font-medium">Estimated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.byModel.map((m) => (
                      <tr key={`${m.provider}:${m.model}`}>
                        <td className="px-4 py-3 font-mono text-ink">{m.provider} / {m.model}</td>
                        <td className="px-4 py-3 font-mono text-ink-secondary">{m.requests}</td>
                        <td className="px-4 py-3 font-mono text-ink-secondary">{m.inputTokens.toLocaleString()} / {m.outputTokens.toLocaleString()}</td>
                        <td className="px-4 py-3 font-mono text-ink">{m.actualCostUsd !== null ? `$${m.actualCostUsd.toFixed(4)}` : '—'}</td>
                        <td className="px-4 py-3 font-mono text-ink">
                          {m.estimatedCostUsd !== null ? `$${m.estimatedCostUsd.toFixed(4)}` : 'Unpriced'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {data.pricingConfigs.length > 0 && (
            <div className="rounded-lg border border-line bg-surface overflow-hidden">
              <div className="px-4 py-3 border-b border-line"><h3 className="text-[13.5px] font-medium text-ink">Configured rate cards</h3></div>
              <div className="divide-y divide-line">
                {data.pricingConfigs.map((cfg) => (
                  <div key={cfg.id} className="px-4 py-3 flex items-center justify-between gap-3 text-[13px]">
                    <div>
                      <span className="font-mono text-ink">{cfg.provider} / {cfg.model}</span>
                      <span className="text-ink-muted"> · ${cfg.inputUsdPerMillion}/1M in · ${cfg.outputUsdPerMillion}/1M out ({cfg.sourceLabel})</span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await costsApi.deletePricing(activeProject.id, cfg.id);
                        await load();
                      }}
                      className="text-ink-muted hover:text-status-err cursor-pointer"
                      aria-label="Delete rate card"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <Modal open={pricingOpen} onClose={() => setPricingOpen(false)} title="Configure model pricing rate">
        <form onSubmit={handleSavePricing} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Provider</label>
              <Input value={provider} onChange={(e) => setProvider(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Model</label>
              <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="gemini-2.5-flash" required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Input ($ / 1M tokens)</label>
              <Input type="number" step="0.0001" min={0} value={inputRate} onChange={(e) => setInputRate(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Output ($ / 1M tokens)</label>
              <Input type="number" step="0.0001" min={0} value={outputRate} onChange={(e) => setOutputRate(e.target.value)} required />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Source label</label>
            <Input value={sourceLabel} onChange={(e) => setSourceLabel(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setPricingOpen(false)}>Cancel</Button>
            <Button type="submit">Save rate card</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
