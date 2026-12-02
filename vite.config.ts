import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        review: resolve(import.meta.dirname, 'review.html'),
        flags: resolve(import.meta.dirname, 'flags.html'),
        host: resolve(import.meta.dirname, 'host.html'),
        party: resolve(import.meta.dirname, 'party.html'),
      },
    },
  },
});
