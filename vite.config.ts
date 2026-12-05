import { defineConfig } from 'vitest/config';
import { localApi } from './server/plugin.ts';

export default defineConfig({
  plugins: [localApi()],
  server: {
    // The local API must never be readable from another origin (see server/guard.ts).
    // host and allowedHosts keep their defaults: Vite's host check blocks DNS rebinding.
    cors: false,
  },
  worker: { format: 'es' },
  build: { target: 'es2024' },
  test: {
    environment: 'node',
    include: ['{src,shared,server,tests,spikes}/**/*.test.ts'],
  },
});
