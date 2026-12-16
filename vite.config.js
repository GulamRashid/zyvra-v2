import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const hasSentryAuthToken = Boolean(process.env.SENTRY_AUTH_TOKEN);

async function readDevRequestBody(req) {
  if (req.body !== undefined || req.readableEnded) return;
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return;
  const chunks = [];
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 4000);
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => { clearTimeout(timer); resolve(); });
    req.on('error', () => { clearTimeout(timer); resolve(); });
    req.on('aborted', () => { clearTimeout(timer); resolve(); });
  });
  if (chunks.length > 0) {
    req.body = Buffer.concat(chunks).toString('utf8');
  }
}

function devApiPlugin() {
  return {
    name: 'dev-api-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url && (req.url.startsWith('/api/ai-guru') || req.url.startsWith('/api/admin-generate-questions'))) {
          try {
            const { handleAiGuru } = await import('./api/ai-guru.js');
            await readDevRequestBody(req);
            await handleAiGuru(req, res);
            return;
          } catch (err) {
            console.error('Dev ai-guru middleware error:', err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message }));
            return;
          }
        }
        if (req.url && req.url.startsWith('/api/evict-device')) {
          try {
            const { handleEvictDevice } = await import('./api/_evictDevice.js');
            await readDevRequestBody(req);
            await handleEvictDevice(req, res);
            return;
          } catch (err) {
            console.error('Dev evict-device middleware error:', err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message }));
            return;
          }
        }
        if (req.url && req.url.startsWith('/api/notes-github')) {
          try {
            const { handleNotesGithub } = await import('./api/_notesGithub.js');
            await readDevRequestBody(req);
            await handleNotesGithub(req, res);
            return;
          } catch (err) {
            console.error('Dev notes-github middleware error:', err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message }));
            return;
          }
        }
        if (req.url && req.url.startsWith('/api/tts')) {
          try {
            const { default: ttsHandler } = await import('./api/tts.js');
            await readDevRequestBody(req);
            await ttsHandler(req, res);
            return;
          } catch (err) {
            console.error('Dev TTS middleware error:', err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message }));
            return;
          }
        }
        next();
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  // Expose server-only .env variables (GEMINI_API_KEYS, SUPABASE_SERVICE_ROLE_KEY, etc.) to devApiPlugin
  const loaded = loadEnv(mode, process.cwd(), '');
  for (const [k, v] of Object.entries(loaded)) {
    if (!process.env[k] && v) {
      process.env[k] = v;
    }
  }

  return {
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  plugins: [
    react(),
    devApiPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['logo-192.png', 'logo-512.png'],
      manifest: {
        name: 'ZYVRA - Exam Prep',
        short_name: 'ZYVRA',
        description: 'A focused preparation space for competitive exams.',
        theme_color: '#0B1120',
        background_color: '#0B1120',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/logo-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/logo-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2}'],
        globIgnores: ['logo.png', '**/*.ttf', '**/*.woff'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true
      }
    }),
    ...(hasSentryAuthToken
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG || 'zyvra',
            project: process.env.SENTRY_PROJECT || 'zyvra-v2',
            authToken: process.env.SENTRY_AUTH_TOKEN,
            sourcemaps: {
              filesToDeleteAfterUpload: ['./dist/**/*.map'],
            },
          }),
        ]
      : [])
  ],
  build: {
    sourcemap: hasSentryAuthToken ? 'hidden' : false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          supabase: ['@supabase/supabase-js'],
          lottie: ['lottie-web'],
          sentry: ['@sentry/react']
        }
      }
    }
  }
  };
});
