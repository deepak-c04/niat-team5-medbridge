import { bindings, defineConfig } from 'cf/config';

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'medbridge-social-good',
    compatibilityDate: '2026-12-08',
    entrypoint: './cloudflare/worker.js',
    assets: { runWorkerFirst: ['/api', '/api/*'], notFoundHandling: 'single-page-application' },
    observability: { enabled: true, redactQueryString: true, logs: { enabled: true }, traces: { enabled: true, headSamplingRate: 0.1 } },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ name: 'medbridge-cloudflare', id: '00000000000000000000000000000001', dev: { remote: false } }),
      AI: mode === 'development' ? false : bindings.ai(),
      MEDBRIDGE_WORKERS_AI_ENABLED: bindings.text('false'),
      MEDBRIDGE_DEMO_PASSWORDS_JSON: bindings.secret(),
      DOCLING_URL: bindings.text(''),
      DOCLING_SERVE_API_KEY: bindings.secret(),
    },
  },
}));
