import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// base './' deixa o site funcionar em qualquer caminho do GitHub Pages (ex.: usuario.github.io/akribe/).
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
});
