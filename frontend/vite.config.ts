import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => ({
  publicDir: false,
  build: {
    assetsInlineLimit: 0,
    outDir: mode === 'preview' ? '../dist/preview' : 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      input:
        mode === 'preview'
          ? [
              'index.html',
              'sign-in.html',
              'sign-in-unavailable.html',
              'consent.html',
              'status-pill-preview.html',
              'charts-preview.html',
            ]
          : [
              'index.html',
              'sign-in.html',
              'sign-in-unavailable.html',
              'consent.html',
            ],
    },
  },
  server: { fs: { allow: ['..'] } },
  test: {
    environment: 'jsdom',
    setupFiles: ['../tools/preview/pin-clock.mjs'],
    include: ['src/**/*.test.ts', '../tools/**/*.test.ts'],
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/*-preview.ts'],
    },
  },
}))
