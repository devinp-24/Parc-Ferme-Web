import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SHARED = path.resolve(here, '../shared');

export default defineConfig({
  root: here,
  plugins: [react()],
  resolve: {
    alias: { '@shared': SHARED },
  },
  server: {
    port: 5177,
    strictPort: true,
    // shared/ lives outside this folder; Vite refuses to serve it unless allowed.
    fs: { allow: [here, SHARED] },
  },
  build: {
    outDir: path.resolve(here, '../dist'),
    emptyOutDir: true,
  },
});
