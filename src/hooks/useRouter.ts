import { useCallback, useEffect, useState } from 'react';
import type { ParsedRoute } from '../types';

function parseQuery(rawQuery: string | undefined): Record<string, string> {
  if (!rawQuery) return {};
  const result: Record<string, string> = {};
  const params = new URLSearchParams(rawQuery);
  params.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

export function parseHash(rawHash: string): ParsedRoute {
  const cleaned = rawHash.replace(/^#/, '') || '/';
  const normalized = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  const [path, rawQuery] = normalized.split('?');
  const query = parseQuery(rawQuery);

  const traceMatch = path.match(/^\/traces\/([^/]+)$/);
  if (traceMatch) {
    return {
      pattern: '/traces/:id',
      path,
      params: { id: decodeURIComponent(traceMatch[1]) },
      query,
    };
  }

  const errorMatch = path.match(/^\/errors\/([^/]+)$/);
  if (errorMatch) {
    return {
      pattern: '/errors/:id',
      path,
      params: { id: decodeURIComponent(errorMatch[1]) },
      query,
    };
  }

  const issueMatch = path.match(/^\/issues\/([^/]+)$/);
  if (issueMatch) {
    return {
      pattern: '/issues/:id',
      path,
      params: { id: decodeURIComponent(issueMatch[1]) },
      query,
    };
  }

  const projectMatch = path.match(/^\/projects\/([^/]+)$/);
  if (projectMatch) {
    return {
      pattern: '/projects/:id',
      path,
      params: { id: decodeURIComponent(projectMatch[1]) },
      query,
    };
  }

  switch (path) {
    case '/':
    case '/home':
      return { pattern: '/', path: '/', params: {}, query };
    case '/traces':
      return { pattern: '/traces', path, params: {}, query };
    case '/errors':
      return { pattern: '/errors', path, params: {}, query };
    case '/issues':
      return { pattern: '/issues', path, params: {}, query };
    case '/logs':
      return { pattern: '/logs', path, params: {}, query };
    case '/monitoring':
      return { pattern: '/monitoring', path, params: {}, query };
    case '/service-map':
      return { pattern: '/service-map', path, params: {}, query };
    case '/analytics':
      return { pattern: '/analytics', path, params: {}, query };
    case '/operations':
      return { pattern: '/operations', path, params: {}, query };
    case '/alerts':
      return { pattern: '/alerts', path, params: {}, query };
    case '/incidents':
      return { pattern: '/incidents', path, params: {}, query };
    case '/releases':
      return { pattern: '/releases', path, params: {}, query };
    case '/synthetics':
      return { pattern: '/synthetics', path, params: {}, query };
    case '/slos':
      return { pattern: '/slos', path, params: {}, query };
    case '/costs':
      return { pattern: '/costs', path, params: {}, query };
    case '/dashboards':
      return { pattern: '/dashboards', path, params: {}, query };
    case '/security':
      return { pattern: '/security', path, params: {}, query };
    case '/team':
      return { pattern: '/team', path, params: {}, query };
    case '/projects':
      return { pattern: '/projects', path, params: {}, query };
    case '/api-keys':
      return { pattern: '/api-keys', path, params: {}, query };
    case '/onboarding':
      return { pattern: '/onboarding', path, params: {}, query };
    case '/docs':
      return { pattern: '/docs', path, params: {}, query };
    case '/feedback':
      return { pattern: '/feedback', path, params: {}, query };
    case '/settings':
      return { pattern: '/settings', path, params: {}, query };
    case '/auth/login':
      return { pattern: '/auth/login', path, params: {}, query };
    case '/auth/register':
      return { pattern: '/auth/register', path, params: {}, query };
    case '/auth/verify-email':
      return { pattern: '/auth/verify-email', path, params: {}, query };
    case '/auth/forgot-password':
      return { pattern: '/auth/forgot-password', path, params: {}, query };
    case '/auth/reset-password':
      return { pattern: '/auth/reset-password', path, params: {}, query };
    case '/account/pending-deletion':
      return { pattern: '/account/pending-deletion', path, params: {}, query };
    case '/account/recover':
      return { pattern: '/account/recover', path, params: {}, query };
    case '/overview':
      return { pattern: '/overview', path: '/overview', params: {}, query };
    default:
      return { pattern: '/', path: '/', params: {}, query };
  }
}

export function useRouter() {
  const [route, setRoute] = useState<ParsedRoute>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    const target = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
    if (window.location.hash !== `#${target}`) {
      window.location.hash = target;
    } else {
      setRoute(parseHash(`#${target}`));
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  return { route, navigate };
}
