import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientNodeModules = path.resolve(__dirname, 'node_modules');
const isVitest = Boolean(process.env.VITEST);

export default defineConfig({
  cacheDir: path.resolve(clientNodeModules, '.vite'),
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (
            normalized.includes('/node_modules/react-router/') ||
            normalized.includes('/node_modules/react-router-dom/')
          ) {
            return 'vendor-router';
          }
          return undefined;
        },
      },
    },
  },
  resolve: {
    alias: {
      ...(isVitest
        ? {
            '@testing-library/jest-dom/vitest': path.resolve(
              clientNodeModules,
              '@testing-library/jest-dom/vitest.js'
            ),
            '@testing-library/react': path.resolve(clientNodeModules, '@testing-library/react'),
            vitest: path.resolve(clientNodeModules, 'vitest'),
          }
        : {}),
      react: path.resolve(clientNodeModules, 'react'),
      'react-dom': path.resolve(clientNodeModules, 'react-dom'),
      'react-router-dom': path.resolve(clientNodeModules, 'react-router-dom'),
    },
  },
  server: {
    port: 5173,
    fs: {
      // Strictly limit dev file access to client/ and client test fixtures (never .env or server/)
      allow: [__dirname, path.resolve(__dirname, '../tests/client')],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
    },
  },
  test: {
    dir: path.resolve(__dirname, '../tests/client'),
    environment: 'jsdom',
    globals: true,
    include: ['**/*.test.{js,jsx}'],
    setupFiles: [path.resolve(__dirname, '../tests/client/setup.js')],
  },
});
