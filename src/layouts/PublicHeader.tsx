import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { BrandMark } from '../components/ui/BrandMark';
import { Button } from '../components/ui/Button';

interface PublicHeaderProps {
  isAuthenticated: boolean;
  onNavigate: (path: string) => void;
  onSectionClick?: (sectionId: string) => void;
  activePage?: 'home' | 'docs';
}

export function PublicHeader({
  isAuthenticated,
  onNavigate,
  onSectionClick,
  activePage = 'home',
}: PublicHeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleSection = (sectionId: string) => {
    setMobileOpen(false);
    if (activePage === 'home' && onSectionClick) {
      onSectionClick(sectionId);
      return;
    }
    onNavigate('/');
    window.setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-canvas/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1200px] items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            onNavigate('/');
          }}
          className="cursor-pointer rounded-sm focus-visible:outline-accent whitespace-nowrap shrink-0"
          aria-label="Ghost Request home"
        >
          <BrandMark />
        </button>

        <nav
          className="hidden md:flex items-center gap-7 text-[13.5px] font-medium text-ink-secondary"
          aria-label="Public navigation"
        >
          <button
            type="button"
            onClick={() => handleSection('features')}
            className="hover:text-ink transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Features
          </button>
          <button
            type="button"
            onClick={() => handleSection('how-it-works')}
            className="hover:text-ink transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
          >
            How It Works
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/docs')}
            className={
              activePage === 'docs'
                ? 'text-ink whitespace-nowrap shrink-0 cursor-pointer'
                : 'hover:text-ink transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer'
            }
          >
            Documentation
          </button>
        </nav>

        <div className="hidden md:flex items-center gap-2.5 shrink-0">
          {isAuthenticated ? (
            <Button variant="primary" size="sm" onClick={() => onNavigate('/overview')}>
              Dashboard
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => onNavigate('/auth/login')}>
                Login
              </Button>
              <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/register')}>
                Get Started
              </Button>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary hover:text-ink shrink-0 cursor-pointer"
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-line bg-surface px-4 py-4 space-y-3">
          <div className="flex flex-col space-y-1">
            <button
              type="button"
              onClick={() => handleSection('features')}
              className="w-full text-left px-2 py-2 text-[14px] font-medium text-ink-secondary hover:text-ink rounded-md hover:bg-surface-hover cursor-pointer"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => handleSection('how-it-works')}
              className="w-full text-left px-2 py-2 text-[14px] font-medium text-ink-secondary hover:text-ink rounded-md hover:bg-surface-hover cursor-pointer"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onNavigate('/docs');
              }}
              className="w-full text-left px-2 py-2 text-[14px] font-medium text-ink-secondary hover:text-ink rounded-md hover:bg-surface-hover cursor-pointer"
            >
              Documentation
            </button>
          </div>
          <div className="flex items-center gap-2 border-t border-line pt-3">
            {isAuthenticated ? (
              <Button
                variant="primary"
                className="w-full"
                onClick={() => {
                  setMobileOpen(false);
                  onNavigate('/overview');
                }}
              >
                Dashboard
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  className="flex-1"
                  onClick={() => {
                    setMobileOpen(false);
                    onNavigate('/auth/login');
                  }}
                >
                  Login
                </Button>
                <Button
                  variant="primary"
                  className="flex-1"
                  onClick={() => {
                    setMobileOpen(false);
                    onNavigate('/auth/register');
                  }}
                >
                  Get Started
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

export function PublicFooter({ onNavigate }: { onNavigate: (path: string) => void }) {
  return (
    <footer className="border-t border-line bg-surface/40">
      <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
          <div className="space-y-2.5 max-w-sm">
            <BrandMark />
            <p className="text-[13px] leading-relaxed text-ink-secondary">
              Understand every request. Find every failure. API execution intelligence for Node.js
              developers.
            </p>
            <p className="text-[12px] font-mono text-ink-muted">Public Beta · v0.1.0-beta.1</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-8 text-[13px]">
            <div className="space-y-2.5">
              <p className="font-medium text-ink">Product</p>
              <ul className="space-y-2 text-ink-secondary">
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('/');
                      window.setTimeout(
                        () => document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' }),
                        60,
                      );
                    }}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    Features
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('/');
                      window.setTimeout(
                        () => document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' }),
                        60,
                      );
                    }}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    How It Works
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('/');
                      window.setTimeout(
                        () => document.getElementById('sdk')?.scrollIntoView({ behavior: 'smooth' }),
                        60,
                      );
                    }}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    Node.js SDK
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="font-medium text-ink">Documentation</p>
              <ul className="space-y-2 text-ink-secondary">
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('/docs?section=getting-started')}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    Getting Started
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('/docs?section=sdk')}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    SDK Guide
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('/docs?section=api')}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    API Reference
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="font-medium text-ink">Account</p>
              <ul className="space-y-2 text-ink-secondary">
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('/auth/login')}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    Login
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('/auth/register')}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    Get Started
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate('/docs?section=privacy')}
                    className="hover:text-ink transition-colors cursor-pointer"
                  >
                    Privacy &amp; Data
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-2 border-t border-line pt-6 text-[12px] text-ink-muted sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} Ghost Request</span>
          <span>Zero-dependency @ghost-request/node SDK · Self-hostable with MongoDB</span>
        </div>
      </div>
    </footer>
  );
}
