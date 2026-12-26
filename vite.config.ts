import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {defineConfig} from 'vite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

function createGracefulApiProxy() {
  const rawTarget = process.env.BACKEND_PROXY_TARGET || 'http://127.0.0.1:4000';
  const targetUrl = new URL(rawTarget);

  return {
    name: 'ghost-request-api-proxy',
    configureServer(server: {
      middlewares: {
        use: (
          route: string,
          handler: (
            req: http.IncomingMessage,
            res: http.ServerResponse,
            next: () => void,
          ) => void,
        ) => void;
      };
    }) {
      const forwardToBackend = (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        forwardedPath: string,
        isHtmlFallback: boolean,
      ) => {
        const proxyReq = http.request(
          {
            hostname: targetUrl.hostname,
            port: Number(targetUrl.port || 80),
            path: forwardedPath,
            method: req.method,
            headers: {
              ...req.headers,
              host: targetUrl.host,
            },
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
            proxyRes.pipe(res, {end: true});
          },
        );

        proxyReq.on('error', () => {
          if (res.headersSent) {
            res.end();
            return;
          }
          if (isHtmlFallback) {
            res.writeHead(500, {'Content-Type': 'text/html; charset=utf-8'});
            res.end(
              '<!doctype html><html><body><script>if(window.opener){window.opener.postMessage({type:"OAUTH_AUTH_ERROR",error:"Authentication server is unreachable."},window.location.origin);window.close();}</script><p>Authentication server is unreachable.</p></body></html>',
            );
            return;
          }
          res.writeHead(503, {'Content-Type': 'application/json'});
          res.end(
            JSON.stringify({
              success: false,
              statusCode: 503,
              error: 'Service Unavailable',
              message:
                'Cannot reach the Ghost Request API server on port 4000. Start MongoDB and run the backend server to enable live auth, projects, and API keys.',
              path: forwardedPath,
              timestamp: new Date().toISOString(),
            }),
          );
        });

        req.pipe(proxyReq, {end: true});
      };

      server.middlewares.use('/api', (req, res) => {
        forwardToBackend(req, res, `/api${req.url || ''}`, false);
      });

      server.middlewares.use('/auth/callback', (req, res, next) => {
        const suffix = req.url || '';
        // Only proxy /auth/callback and /auth/callback/ (with optional query string).
        if (suffix === '' || suffix === '/' || suffix.startsWith('?') || suffix.startsWith('/?')) {
          forwardToBackend(req, res, `/auth/callback${suffix}`, true);
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      createGracefulApiProxy(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
