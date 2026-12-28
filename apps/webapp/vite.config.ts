import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import {
  qozaraPwaVersionPlugin,
  PWA_VERSION_GLOB_IGNORES,
  createAgentManifestFields,
} from '@qozara/pwa-kit/vite';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'path';
import fs from 'fs';

const SRI_ATTR_REGEX = {
  src: /(?<![\w-])src=(["'])([^"']+)\1/i,
  href: /(?<![\w-])href=(["'])([^"']+)\1/i,
} as const;

export function injectSriIntoHtml(
  html: string,
  base: string,
  readAsset: (resourcePath: string) => Buffer | string | Uint8Array | undefined
): string {
  const injectIntegrity = (tag: string, attr: 'src' | 'href'): string => {
    const match = tag.match(SRI_ATTR_REGEX[attr]);
    if (!match) return tag;

    const rawUrl = match[2];
    if (/^(?:https?:)?\/\//i.test(rawUrl) || rawUrl.startsWith('data:')) {
      return tag;
    }

    const cleanUrl = rawUrl.split(/[?#]/, 1)[0];
    let resourcePath = cleanUrl;
    if (base && base !== './' && resourcePath.startsWith(base)) {
      resourcePath = resourcePath.slice(base.length);
    }
    resourcePath = resourcePath.replace(/^\.?\//, '');

    const source = readAsset(resourcePath);
    if (source === undefined) return tag;

    const integrity = `sha384-${createHash('sha384').update(source).digest('base64')}`;

    const additions: string[] = [];
    if (!/(?<![\w-])integrity=/i.test(tag)) {
      additions.push(`integrity="${integrity}"`);
    }
    if (!/(?<![\w-])crossorigin\b/i.test(tag)) {
      additions.push('crossorigin="anonymous"');
    }
    if (additions.length === 0) return tag;

    return tag.replace(/\s*(\/?>)$/, ` ${additions.join(' ')}$1`);
  };

  return html.replace(
    /<!--[\s\S]*?-->|<script\b[^>]*>|<link\b[^>]*>/gi,
    (token) => {
      if (token.startsWith('<!--')) return token;
      if (/^<script\b/i.test(token)) {
        return injectIntegrity(token, 'src');
      }
      if (/(?<![\w-])rel=(["'])(?:stylesheet|modulepreload)\1/i.test(token)) {
        return injectIntegrity(token, 'href');
      }
      return token;
    }
  );
}

export function sriPlugin(): Plugin {
  let base = '/';

  return {
    name: 'qozara-sri',
    apply: 'build',
    enforce: 'post',
    configResolved(resolvedConfig) {
      base = resolvedConfig.base;
    },
    writeBundle(_options, bundle) {
      const targetDir = path.resolve(__dirname, 'dist');
      const baseUrl = pathToFileURL(`${targetDir}${path.sep}`);
      const readBundledFile = (relPath: string): Buffer | undefined => {
        if (
          !Object.hasOwn(bundle, relPath) ||
          relPath.includes('..') ||
          relPath.includes('\\') ||
          path.isAbsolute(relPath)
        ) {
          return undefined;
        }
        const fileUrl = new URL(relPath, baseUrl);
        if (!fileUrl.href.startsWith(baseUrl.href) || !fs.existsSync(fileUrl)) {
          return undefined;
        }
        return fs.readFileSync(fileUrl);
      };

      for (const fileName of Object.keys(bundle)) {
        if (!fileName.endsWith('.html')) continue;
        const item = bundle[fileName];
        if (!item || item.type !== 'asset') continue;

        const htmlBuf = readBundledFile(fileName);
        if (!htmlBuf) continue;

        const html = htmlBuf.toString('utf8');
        const updated = injectSriIntoHtml(html, base, readBundledFile);

        if (updated !== html) {
          const htmlUrl = new URL(fileName, baseUrl);
          if (htmlUrl.href.startsWith(baseUrl.href)) {
            fs.writeFileSync(htmlUrl, updated, 'utf8');
          }
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const rawCatalogUrl = (env.VITE_CATALOG_BASE_URL || process.env.VITE_CATALOG_BASE_URL || '').trim();
  const rawAiProxyUrl = (env.VITE_AI_PROXY_URL || process.env.VITE_AI_PROXY_URL || '').trim();

  let cspCatalogDomain = '';
  if (rawCatalogUrl) {
    try {
      cspCatalogDomain = new URL(rawCatalogUrl).origin;
    } catch {
      try {
        cspCatalogDomain = new URL(`https://${rawCatalogUrl}`).origin;
      } catch {
        // Ignore invalid URL formatting
      }
    }
  }

  let cspAiDomain = '';
  if (rawAiProxyUrl) {
    try {
      cspAiDomain = new URL(rawAiProxyUrl).origin;
    } catch {
      try {
        cspAiDomain = new URL(`https://${rawAiProxyUrl}`).origin;
      } catch {
        // Ignore invalid URL formatting
      }
    }
  }

  return {
    plugins: [
      {
        name: 'fix-sqlite-worker',
        enforce: 'pre',
        transform(code, id) {
          if (id.includes('sqlite-wasm-http/dist/index.js')) {
            return code.replace(
              /new Worker\(new URL\('\.\/sqlite-worker\.js', import\.meta\.url\)\)/g,
              "new Worker(new URL('./sqlite-worker.js', import.meta.url), { type: 'module' })"
            ).replace(
              /new Worker\(new URL\('\.\/vfs-http-worker\.js', import\.meta\.url\)\)/g,
              "new Worker(new URL('./vfs-http-worker.js', import.meta.url), { type: 'module' })"
            );
          }
        }
      },
      {
        name: 'csp-injector',
        transformIndexHtml(html) {
          return html
            .replace('__VITE_CSP_CATALOG_DOMAIN__', cspCatalogDomain ? ` ${cspCatalogDomain}` : '')
            .replace('__VITE_CSP_AI_DOMAIN__', cspAiDomain ? ` ${cspAiDomain}` : '')
            .replace(/connect-src\s+([^;]+);/, (_match, group) => {
              const cleaned = group.trim().replace(/\s+/g, ' ');
              return `connect-src ${cleaned};`;
            });
        }
      },
      {
        name: 'serve-etl-catalog',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (req.url === '/catalog.sqlite' || req.url === '/catalog_meta.json') {
              const filePath = path.resolve(__dirname, '../../apps/etl-pipeline/dist-cdn', req.url.slice(1));
              if (fs.existsSync(filePath)) {
                res.setHeader('Access-Control-Allow-Origin', '*');
                if (req.url === '/catalog.sqlite') {
                  res.setHeader('Accept-Ranges', 'bytes');
                  res.setHeader('Content-Type', 'application/vnd.sqlite3');
                } else {
                  res.setHeader('Content-Type', 'application/json');
                }
                const stat = fs.statSync(filePath);
                res.setHeader('Content-Length', stat.size);
                
                // Extremely basic range support for local sqlite-wasm-http tests
                if (req.headers.range) {
                  const parts = req.headers.range.replace(/bytes=/, "").split("-");
                  const partialstart = parts[0];
                  const partialend = parts[1];
                  const start = parseInt(partialstart, 10);
                  const end = partialend ? parseInt(partialend, 10) : stat.size - 1;
                  const chunksize = (end - start) + 1;
                  res.statusCode = 206;
                  res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
                  res.setHeader('Content-Length', chunksize);
                  const stream = fs.createReadStream(filePath, { start, end });
                  stream.pipe(res);
                } else {
                  fs.createReadStream(filePath).pipe(res);
                }
                return;
              }
            }
            next();
          });
        }
      },
      react(),
      tailwindcss(),
      sriPlugin(),
      qozaraPwaVersionPlugin({ defineKey: '__APP_VERSION__' }),
    VitePWA({
      registerType: 'prompt',
      useCredentials: true,
      manifest: {
        name: 'Quomida',
        short_name: 'Quomida',
        description: 'Privacy-First Local Calorie & Macro Tracker',
        theme_color: '#020617',
        background_color: '#020617',
        display: 'standalone',
        icons: [
          {
            src: 'icon-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'maskable-icon-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ],
        ...createAgentManifestFields(),
      },
      workbox: {
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024, // 10 MB limit
        globPatterns: ['**/*.{js,css,html,ico,png,svg,sqlite}'],
        globIgnores: [...PWA_VERSION_GLOB_IGNORES],
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'navigation-cache'
            }
          },
          {
            urlPattern: ({ request }) =>
              request.destination === 'style' ||
              request.destination === 'script' ||
              request.destination === 'image',
            handler: 'CacheFirst',
            options: {
              cacheName: 'static-assets-cache'
            }
          }
        ]
      }
    })
  ],
  resolve: {
    alias: {
      '@quomida/domain-core': path.resolve(__dirname, '../../packages/domain-core/src/index.ts'),
      '@quomida/cloud-providers/testing': path.resolve(__dirname, '../../packages/cloud-providers/src/testing/index.ts'),
      '@quomida/cloud-providers': path.resolve(__dirname, '../../packages/cloud-providers/src/index.ts'),
      '@quomida/ai-services': path.resolve(__dirname, '../../packages/ai-services/src/index.ts'),
      '@quomida/i18n-locales': path.resolve(__dirname, '../../packages/i18n-locales/src/index.ts')
    }
  },
  worker: {
    format: 'es'
  },
  optimizeDeps: {
    exclude: ['@sqlite.org/sqlite-wasm', 'sqlite-wasm-http']
  },
  server: {
    port: 3000
  },
  preview: {
    port: 3000
  }
  };
});
