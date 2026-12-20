import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';
import { handler as chefRecommendHandler } from './netlify/functions/chef-recommend.js';

/**
 * Plugin solo de desarrollo local (`npm run dev`):
 * Sirve `/.netlify/functions/chef-recommend` directamente desde Vite para
 * probar el Chef IA en local sin necesitar `netlify dev`.
 */
function localNetlifyFunctionsPlugin() {
  return {
    name: 'local-netlify-functions-dev',
    configureServer(server) {
      server.middlewares.use('/.netlify/functions/chef-recommend', async (req, res) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', async () => {
          try {
            const rawBody = Buffer.concat(chunks).toString('utf-8');
            const result = await chefRecommendHandler({
              httpMethod: req.method || 'POST',
              body: rawBody,
              headers: req.headers,
            });
            res.statusCode = result.statusCode || 200;
            if (result.headers) {
              for (const [k, v] of Object.entries(result.headers)) {
                res.setHeader(k, v);
              }
            }
            res.end(result.body || '');
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: err?.message || 'Error interno en Chef IA local.' }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [localNetlifyFunctionsPlugin()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks: {
          supabase: ['@supabase/supabase-js'],
          qrcode: ['qrcode'],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
