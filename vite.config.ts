import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5180,
    open: false,
    watch: {
      ignored: ['**/mapNG_export_*/**', '**/reference/**'],
    },
  },
  build: {
    target: 'es2020',
    sourcemap: false,
  },
});
