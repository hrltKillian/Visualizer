import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Phase 3 registers the local yt-dlp API plugin here: plugins: [localApi()].
  plugins: [],
  server: {
    // The local API must never be readable from another origin (see server/guard.ts).
    cors: false,
  },
  worker: { format: 'es' },
  build: { target: 'es2024' },
  test: {
    environment: 'node',
    include: ['{src,shared,server,tests,spikes}/**/*.test.ts'],
  },
});
