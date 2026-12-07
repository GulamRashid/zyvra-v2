import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const hasSentryAuthToken = Boolean(process.env.SENTRY_AUTH_TOKEN);

function devApiPlugin() {
  return {
    name: 'dev-api-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url && req.url.startsWith('/api/notes-github')) {
          try {
            const { handleNotesGithub } = await import('./api/_notesGithub.js');
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            if (chunks.length > 0) {
              req.body = Buffer.concat(chunks).toString('utf8');
            }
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

export default defineConfig({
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
});
