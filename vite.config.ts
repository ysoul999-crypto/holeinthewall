import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base supports both root domain and GitHub Pages subpaths (/repo-name/)
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
  server: {
    host: true,
    port: 5173,
  },
});
