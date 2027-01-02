import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy, Plus, Shield, Trash2, Users } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Select } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiClientError } from '../services/apiClient';
import {
  organizationsApi,
  type OrganizationAuditLogView,
  type OrganizationInviteView,
  type OrganizationMemberView,
  type OrganizationRole,
  type OrganizationView,
} from '../services/phase7Api';
import { formatTimestamp } from '../utils/format';

interface TeamPageProps {
  isAuthenticated: boolean;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

export function TeamPage({ isAuthenticated, timezone, onNotify, onNavigate }: TeamPageProps) {
  const [orgs, setOrgs] = useState<OrganizationView[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [members, setMembers] = useState<OrganizationMemberView[]>([]);
  const [invites, setInvites] = useState<OrganizationInviteView[]>([]);
  const [auditLogs, setAuditLogs] = useState<OrganizationAuditLogView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [orgDesc, setOrgDesc] = useState('');

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<OrganizationRole, 'OWNER'>>('DEVELOPER');
  const [issuedToken, setIssuedToken] = useState<string | null>(null);

  const [acceptOpen, setAcceptOpen] = useState(false);
  const [acceptToken, setAcceptToken] = useState('');

  const loadOrgs = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setError(null);
    try {
      const list = await organizationsApi.list();
      setOrgs(list);
      setSelectedOrgId((prev) =>
        prev && list.some((o) => o.id === prev) ? prev : list[0]?.id ?? '',
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load organizations.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  const loadDetails = useCallback(async (orgId: string) => {
    if (!orgId) {
      setMembers([]);
      setInvites([]);
      setAuditLogs([]);
      return;
    }
    try {
      const details = await organizationsApi.getDetails(orgId);
      setMembers(details.members);
      setInvites(details.invites);
      const canAdmin =
        details.organization.role === 'OWNER' || details.organization.role === 'ADMIN';
      if (canAdmin) {
        const audit = await organizationsApi.listAuditLogs(orgId);
        setAuditLogs(audit.items);
      } else {
        setAuditLogs([]);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load team details.');
    }
  }, []);

  useEffect(() => {
    void loadOrgs();
  }, [loadOrgs]);

  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('invite');
    if (tokenFromUrl && tokenFromUrl.trim()) {
      setAcceptToken(tokenFromUrl.trim());
      setAcceptOpen(true);
      params.delete('invite');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (selectedOrgId) void loadDetails(selectedOrgId);
  }, [selectedOrgId, loadDetails]);

  const selectedOrg = orgs.find((o) => o.id === selectedOrgId) ?? null;
  const canManage =
    selectedOrg?.role === 'OWNER' || selectedOrg?.role === 'ADMIN';

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgName.trim()) return;
    try {
      const created = await organizationsApi.create({
        name: orgName.trim(),
        description: orgDesc.trim() || undefined,
      });
      setOrgs((prev) => [created, ...prev]);
      setSelectedOrgId(created.id);
      setOrgName('');
      setOrgDesc('');
      setCreateOpen(false);
      onNotify('Organization created', `${created.name} is ready.`, 'success');
    } catch (err) {
      onNotify(
        'Creation failed',
        err instanceof ApiClientError ? err.message : 'Unable to create organization.',
        'error',
      );
    }
  };

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId || !inviteEmail.trim()) return;
    try {
      const targetEmail = inviteEmail.trim();
      const res = await organizationsApi.invite(selectedOrgId, {
        email: targetEmail,
        role: inviteRole,
      });
      setInviteEmail('');
      await loadDetails(selectedOrgId);
      if (res.emailSent) {
        setIssuedToken(null);
        setInviteOpen(false);
        onNotify(
          'Invitation emailed',
          `A one-time invitation link was sent to ${targetEmail}.`,
          'success',
        );
      } else if (res.inviteToken) {
        setIssuedToken(res.inviteToken);
        onNotify(
          'Invitation created (email not sent)',
          'SMTP is not configured in this environment. Copy the one-time token below.',
          'neutral',
        );
      } else {
        setIssuedToken(null);
        setInviteOpen(false);
        onNotify('Invitation created', undefined, 'success');
      }
    } catch (err) {
      onNotify(
        'Invite failed',
        err instanceof ApiClientError ? err.message : 'Unable to create invitation.',
        'error',
      );
    }
  };

  const handleAcceptInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!acceptToken.trim()) return;
    try {
      const res = await organizationsApi.acceptInvite(acceptToken.trim());
      setAcceptToken('');
      setAcceptOpen(false);
      await loadOrgs();
      setSelectedOrgId(res.organizationId);
      onNotify('Joined organization', `Assigned role: ${res.role}.`, 'success');
    } catch (err) {
      onNotify(
        'Could not accept invite',
        err instanceof ApiClientError ? err.message : 'Invalid or expired token.',
        'error',
      );
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Team Management"
          description="Organizations, role-based access control, invitations, and audit logs."
        />
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="Sign in to manage teams"
          description="Create an organization, invite members, and enforce OWNER, ADMIN, DEVELOPER, and VIEWER permissions."
          action={<Button onClick={() => onNavigate('/auth/login')}>Sign in</Button>}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team Management"
        description="Manage organizations, members, role permissions, invitations, and membership audit logs."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setAcceptOpen(true)}>
              Accept invite
            </Button>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New organization
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadOrgs()} />}

      {!loading && orgs.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="No organizations yet"
          description="Your personal projects work seamlessly without an organization. Create one whenever you are ready to collaborate with a team."
          action={<Button onClick={() => setCreateOpen(true)}>Create organization</Button>}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
          <aside className="rounded-lg border border-line bg-surface divide-y divide-line h-fit">
            {orgs.map((org) => (
              <button
                key={org.id}
                type="button"
                onClick={() => setSelectedOrgId(org.id)}
                className={`w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                  org.id === selectedOrgId ? 'bg-surface-elevated' : 'hover:bg-surface-hover/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-medium text-ink truncate">{org.name}</span>
                  <span className="font-mono text-[11px] text-ink-muted">{org.role}</span>
                </div>
                <p className="text-[12px] text-ink-muted mt-1">
                  {org.memberCount} member{org.memberCount === 1 ? '' : 's'} · {org.projectCount} project{org.projectCount === 1 ? '' : 's'}
                </p>
              </button>
            ))}
          </aside>

          {selectedOrg && (
            <div className="space-y-6 min-w-0">
              <div className="rounded-lg border border-line bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[16px] font-medium text-ink">{selectedOrg.name}</h2>
                    <p className="text-[13px] text-ink-muted mt-0.5">
                      {selectedOrg.description || 'No description provided.'}
                    </p>
                  </div>
                  {canManage && (
                    <Button size="sm" onClick={() => { setIssuedToken(null); setInviteOpen(true); }}>
                      <Plus className="h-3.5 w-3.5" />
                      Invite member
                    </Button>
                  )}
                </div>
                <div className="mt-4 pt-4 border-t border-line flex flex-wrap gap-2 text-[12px] text-ink-muted">
                  <Shield className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>Your role: <strong className="text-ink font-mono">{selectedOrg.role}</strong></span>
                  <span className="text-line-strong">·</span>
                  <span>{selectedOrg.permissions.length} granted permissions</span>
                </div>
              </div>

              <div className="rounded-lg border border-line bg-surface overflow-hidden">
                <div className="px-4 py-3 border-b border-line">
                  <h3 className="text-[13.5px] font-medium text-ink">Members ({members.length})</h3>
                </div>
                <div className="divide-y divide-line">
                  {members.map((m) => (
                    <div key={m.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-medium text-ink truncate">
                          {m.name || m.email || m.userId}
                        </p>
                        <p className="text-[12px] text-ink-muted truncate">{m.email || m.userId}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {canManage &&
                          m.role !== 'OWNER' &&
                          (selectedOrg.role === 'OWNER' || m.role !== 'ADMIN') ? (
                          <Select
                            value={m.role}
                            aria-label={`Role for ${m.email || m.userId}`}
                            onChange={async (e) => {
                              try {
                                await organizationsApi.updateMemberRole(
                                  selectedOrg.id,
                                  m.id,
                                  e.target.value as Exclude<OrganizationRole, 'OWNER'>,
                                );
                                await loadDetails(selectedOrg.id);
                                onNotify('Role updated', undefined, 'success');
                              } catch (err) {
                                onNotify(
                                  'Update failed',
                                  err instanceof ApiClientError ? err.message : 'Unable to update role.',
                                  'error',
                                );
                              }
                            }}
                            className="h-8 text-[12px]"
                          >
                            {selectedOrg.role === 'OWNER' && <option value="ADMIN">ADMIN</option>}
                            <option value="DEVELOPER">DEVELOPER</option>
                            <option value="VIEWER">VIEWER</option>
                          </Select>
                        ) : (
                          <span className="font-mono text-[12px] text-ink-secondary px-2">{m.role}</span>
                        )}
                        {canManage &&
                          m.role !== 'OWNER' &&
                          (selectedOrg.role === 'OWNER' || m.role !== 'ADMIN') && (
                          <button
                            type="button"
                            onClick={async () => {
                              await organizationsApi.removeMember(selectedOrg.id, m.id);
                              await loadDetails(selectedOrg.id);
                              onNotify('Member removed', undefined, 'neutral');
                            }}
                            className="p-1.5 text-ink-muted hover:text-status-err transition-colors cursor-pointer"
                            aria-label={`Remove ${m.email || m.userId}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {canManage && invites.length > 0 && (
                <div className="rounded-lg border border-line bg-surface overflow-hidden">
                  <div className="px-4 py-3 border-b border-line">
                    <h3 className="text-[13.5px] font-medium text-ink">Invitations ({invites.length})</h3>
                  </div>
                  <div className="divide-y divide-line">
                    {invites.map((inv) => (
                      <div key={inv.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-[13px] text-ink">{inv.email}</p>
                          <p className="text-[12px] text-ink-muted">
                            {inv.role} · {inv.status} · expires {formatTimestamp(inv.expiresAt, timezone)}
                          </p>
                        </div>
                        {inv.status === 'pending' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              await organizationsApi.revokeInvite(selectedOrg.id, inv.id);
                              await loadDetails(selectedOrg.id);
                              onNotify('Invitation revoked');
                            }}
                          >
                            Revoke
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {canManage && auditLogs.length > 0 && (
                <div className="rounded-lg border border-line bg-surface overflow-hidden">
                  <div className="px-4 py-3 border-b border-line">
                    <h3 className="text-[13.5px] font-medium text-ink">Membership Audit Log</h3>
                  </div>
                  <div className="divide-y divide-line max-h-72 overflow-y-auto">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="px-4 py-2.5 flex items-center justify-between gap-4 text-[12.5px]">
                        <div>
                          <span className="font-mono text-ink">{log.action}</span>
                          {log.targetEmail && <span className="text-ink-muted"> · {log.targetEmail}</span>}
                        </div>
                        <span className="text-ink-muted shrink-0 font-mono text-[11.5px]">
                          {formatTimestamp(log.createdAt, timezone)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create organization">
        <form onSubmit={handleCreateOrg} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Name</label>
            <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Acme Engineering" required />
          </div>
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Description</label>
            <Input value={orgDesc} onChange={(e) => setOrgDesc(e.target.value)} placeholder="Optional description" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit">Create</Button>
          </div>
        </form>
      </Modal>

      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite member">
        {issuedToken ? (
          <div className="space-y-4">
            <p className="text-[13px] text-ink-secondary">
              SMTP email delivery is unavailable in this environment. Copy this one-time token now; only its hash is stored on the server.
            </p>
            <div className="flex items-center gap-2 rounded-md border border-line bg-canvas p-2.5">
              <code className="text-[12px] font-mono text-ink break-all flex-1">{issuedToken}</code>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard.writeText(issuedToken);
                  onNotify('Copied token');
                }}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="flex justify-end">
              <Button onClick={() => { setIssuedToken(null); setInviteOpen(false); }}>Done</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleInvite} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Email</label>
              <Input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Role</label>
              <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as Exclude<OrganizationRole, 'OWNER'>)}>
                {selectedOrg?.role === 'OWNER' && <option value="ADMIN">ADMIN</option>}
                <option value="DEVELOPER">DEVELOPER</option>
                <option value="VIEWER">VIEWER</option>
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" type="button" onClick={() => setInviteOpen(false)}>Cancel</Button>
              <Button type="submit">Create invite</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={acceptOpen} onClose={() => setAcceptOpen(false)} title="Accept organization invite">
        <form onSubmit={handleAcceptInvite} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Invitation token</label>
            <Input value={acceptToken} onChange={(e) => setAcceptToken(e.target.value)} placeholder="grinv_..." required />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setAcceptOpen(false)}>Cancel</Button>
            <Button type="submit">Join</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
