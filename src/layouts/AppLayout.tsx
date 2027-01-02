import { useState, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  BookOpen,
  ChevronRight,
  Clock,
  Coins,
  Database,
  FileText,
  FolderKanban,
  Gauge,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Network,
  Rocket,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Sun,
  Target,
  Users,
  X,
} from 'lucide-react';
import { BrandMark } from '../components/ui/BrandMark';
import type { Project, RoutePath, ThemeMode, UserProfile } from '../types';
import { cn } from '../utils/format';

interface AppLayoutProps {
  currentPattern: RoutePath;
  breadcrumb: string[];
  projects: Project[];
  activeProject: Project | null;
  activeEnvironment: string;
  availableEnvironments?: string[];
  onSelectProject: (id: string) => void;
  onSelectEnvironment: (env: string) => void;
  onNavigate: (path: string) => void;
  user: UserProfile;
  isAuthenticated?: boolean;
  onSignOut?: () => void;
  onboardingRemaining: number;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  onOpenSearch?: () => void;
  fullBleed?: boolean;
  children: ReactNode;
}

interface NavItem {
  label: string;
  path: string;
  match: RoutePath[];
  icon: typeof LayoutDashboard;
  meta?: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

export function AppLayout({
  currentPattern,
  breadcrumb,
  projects,
  activeProject,
  activeEnvironment,
  availableEnvironments,
  onSelectProject,
  onSelectEnvironment,
  onNavigate,
  user,
  isAuthenticated = false,
  onSignOut,
  onboardingRemaining,
  theme = 'dark',
  onToggleTheme,
  onOpenSearch,
  fullBleed = false,
  children,
}: AppLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navGroups: NavGroup[] = [
    {
      label: 'Observability',
      items: [
        {
          label: 'Overview',
          path: '/overview',
          match: ['/overview'],
          icon: LayoutDashboard,
        },
        {
          label: 'Trace Explorer',
          path: '/traces',
          match: ['/traces', '/traces/:id'],
          icon: Activity,
        },
        {
          label: 'Errors',
          path: '/errors',
          match: ['/errors', '/errors/:id'],
          icon: AlertTriangle,
        },
        {
          label: 'Issues',
          path: '/issues',
          match: ['/issues', '/issues/:id'],
          icon: ShieldAlert,
        },
        {
          label: 'Logs',
          path: '/logs',
          match: ['/logs'],
          icon: ScrollText,
        },
        {
          label: 'Monitoring',
          path: '/monitoring',
          match: ['/monitoring'],
          icon: Database,
        },
        {
          label: 'Service Map',
          path: '/service-map',
          match: ['/service-map'],
          icon: Network,
        },
        {
          label: 'Analytics',
          path: '/analytics',
          match: ['/analytics'],
          icon: BarChart3,
        },
        {
          label: 'Operations',
          path: '/operations',
          match: ['/operations'],
          icon: Gauge,
        },
        {
          label: 'Alerts',
          path: '/alerts',
          match: ['/alerts'],
          icon: Bell,
        },
        {
          label: 'Incidents',
          path: '/incidents',
          match: ['/incidents'],
          icon: Siren,
        },
        {
          label: 'Releases',
          path: '/releases',
          match: ['/releases'],
          icon: Rocket,
        },
        {
          label: 'Synthetics',
          path: '/synthetics',
          match: ['/synthetics'],
          icon: Clock,
        },
        {
          label: 'SLOs',
          path: '/slos',
          match: ['/slos'],
          icon: Target,
        },
        {
          label: 'Custom Dashboards',
          path: '/dashboards',
          match: ['/dashboards'],
          icon: LayoutGrid,
        },
        {
          label: 'Cost Intelligence',
          path: '/costs',
          match: ['/costs'],
          icon: Coins,
        },
        {
          label: 'Security',
          path: '/security',
          match: ['/security'],
          icon: ShieldCheck,
        },
      ],
    },
    {
      label: 'Configuration',
      items: [
        {
          label: 'Projects',
          path: '/projects',
          match: ['/projects', '/projects/:id'],
          icon: FolderKanban,
        },
        {
          label: 'Team',
          path: '/team',
          match: ['/team'],
          icon: Users,
        },
        {
          label: 'API Keys & SDK',
          path: '/api-keys',
          match: ['/api-keys'],
          icon: KeyRound,
        },
        {
          label: 'Onboarding',
          path: '/onboarding',
          match: ['/onboarding'],
          icon: BookOpen,
          meta: onboardingRemaining > 0 ? `${onboardingRemaining} left` : undefined,
        },
      ],
    },
    {
      label: 'Resources',
      items: [
        {
          label: 'Documentation',
          path: '/docs',
          match: ['/docs'],
          icon: FileText,
        },
        {
          label: 'Feedback',
          path: '/feedback',
          match: ['/feedback'],
          icon: MessageSquare,
        },
        {
          label: 'Settings',
          path: '/settings',
          match: ['/settings'],
          icon: Settings,
        },
      ],
    },
  ];

  const handleNav = (path: string) => {
    setMobileOpen(false);
    onNavigate(path);
  };

  const userInitial = (user.name?.trim()[0] || user.email?.trim()[0] || 'G').toUpperCase();
  const envOptions = activeProject
    ? Array.from(new Set([...activeProject.environments, ...(availableEnvironments ?? [])]))
    : [];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-surface border-r border-line">
      <div className="flex h-13 items-center justify-between px-4 shrink-0">
        <button
          type="button"
          onClick={() => handleNav('/overview')}
          className="cursor-pointer rounded-sm focus-visible:outline-accent"
          aria-label="Go to Ghost Request overview"
        >
          <BrandMark />
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface-hover hover:text-ink transition-colors cursor-pointer"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {projects.length > 0 && activeProject && (
        <div className="px-3 pb-3 border-b border-line space-y-2 shrink-0">
          <div className="space-y-1">
            <label htmlFor="sidebar-project-select" className="block px-1 text-[12px] text-ink-muted">
              Project
            </label>
            <select
              id="sidebar-project-select"
              value={activeProject.id}
              onChange={(e) => onSelectProject(e.target.value)}
              className="h-8 w-full rounded-md border border-line bg-canvas px-2.5 text-[13px] font-medium text-ink transition-colors hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer truncate"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="sidebar-env-select" className="sr-only">
              Environment filter
            </label>
            <select
              id="sidebar-env-select"
              value={activeEnvironment}
              onChange={(e) => onSelectEnvironment(e.target.value)}
              className="h-7.5 w-full rounded-md border border-line bg-transparent px-2.5 font-mono text-[12px] text-ink-secondary transition-colors hover:border-line-strong hover:text-ink focus:border-accent focus:outline-none cursor-pointer"
            >
              <option value="all">All environments</option>
              {envOptions.map((env) => (
                <option key={env} value={env}>
                  {env}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Primary">
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-1">
            <p className="px-2.5 pb-1 text-[12px] font-medium text-ink-muted">
              {group.label}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = item.match.includes(currentPattern);
                const Icon = item.icon;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => handleNav(item.path)}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-md px-2.5 h-8.5 text-[13.5px] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer',
                      isActive
                        ? 'bg-surface-elevated text-ink font-medium'
                        : 'text-ink-secondary hover:bg-surface-hover/70 hover:text-ink',
                    )}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={cn(
                          'h-[15px] w-[15px] shrink-0 transition-colors duration-150',
                          isActive ? 'text-ink' : 'text-ink-muted',
                        )}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.meta && (
                      <span className="text-[12px] font-mono tabular-nums text-ink-muted shrink-0">
                        {item.meta}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-line p-3 space-y-1.5 shrink-0">
        <div className="flex items-center gap-2.5 px-1.5 py-1">
          <div
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface-elevated text-[12px] font-medium text-ink-secondary"
            aria-hidden="true"
          >
            {userInitial}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-ink truncate leading-tight">
              {isAuthenticated ? user.name : 'Preview mode'}
            </p>
            <p className="text-[12px] text-ink-muted truncate leading-tight mt-0.5">
              {isAuthenticated ? user.organization || user.email : 'Local sample data'}
            </p>
          </div>
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-surface-hover hover:text-ink transition-colors shrink-0 cursor-pointer"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            if (isAuthenticated && onSignOut) {
              onSignOut();
            } else {
              handleNav('/auth/login');
            }
          }}
          className="flex w-full items-center gap-2 rounded-md px-2 h-8 text-[13px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors duration-150 whitespace-nowrap cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5 text-ink-muted" />
          <span>{isAuthenticated ? 'Sign out' : 'Sign in'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh bg-canvas text-ink flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[240px] shrink-0 sticky top-0 h-dvh">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/55 transition-opacity duration-150"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-[264px] max-w-[84vw] h-full">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 flex h-13 items-center justify-between gap-4 border-b border-line bg-canvas px-4 sm:px-6 lg:px-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:text-ink transition-colors shrink-0 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] min-w-0">
              {breadcrumb.map((segment, idx) => {
                const isLast = idx === breadcrumb.length - 1;
                return (
                  <span key={`${segment}-${idx}`} className="flex items-center gap-1.5 min-w-0">
                    {idx > 0 && (
                      <ChevronRight className="h-3.5 w-3.5 text-ink-muted shrink-0" />
                    )}
                    <span
                      className={cn(
                        'truncate whitespace-nowrap',
                        isLast ? 'font-medium text-ink' : 'text-ink-muted',
                      )}
                    >
                      {segment}
                    </span>
                  </span>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {onOpenSearch && (
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label="Open global search"
                className="inline-flex h-8 items-center gap-2 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink-muted hover:border-line-strong hover:text-ink transition-colors cursor-pointer whitespace-nowrap"
              >
                <Search className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Search…</span>
                <kbd className="hidden md:inline-block rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted leading-none">
                  ⌘K
                </kbd>
              </button>
            )}

            {activeProject && (
              <div className="hidden sm:flex items-center gap-2 text-[12.5px] text-ink-muted shrink-0 whitespace-nowrap">
                <span>{activeProject.name}</span>
                <span aria-hidden="true">/</span>
                <span className="font-mono text-ink-secondary">
                  {activeEnvironment === 'all' ? 'All environments' : activeEnvironment}
                </span>
              </div>
            )}
          </div>
        </header>

        <main
          className={cn(
            'flex-1 min-w-0',
            fullBleed ? 'flex flex-col' : 'px-4 py-6 sm:px-6 sm:py-7 lg:px-8',
          )}
        >
          {fullBleed ? (
            children
          ) : (
            <div className="mx-auto w-full max-w-[1320px]">{children}</div>
          )}
        </main>
      </div>
    </div>
  );
}
