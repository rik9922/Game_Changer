import fs from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const certPath = process.env.VITE_HTTPS_CERT;
const keyPath = process.env.VITE_HTTPS_KEY;
const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:4000';
const httpsConfig =
  certPath && keyPath && fs.existsSync(certPath) && fs.existsSync(keyPath)
    ? {
        cert: fs.readFileSync(certPath),
        key: fs.readFileSync(keyPath)
      }
    : undefined;

const apiProxy = {
  '/api': {
    target: apiTarget,
    changeOrigin: true,
    xfwd: true,
    ws: true
  },
  '/health': {
    target: apiTarget,
    changeOrigin: true,
    xfwd: true
  }
};

export default defineConfig({
  plugins: [react()],
  server: {
    host: process.env.VITE_HOST || '127.0.0.1',
    port: 5173,
    ...(httpsConfig ? { https: httpsConfig } : {}),
    proxy: apiProxy
  },
  preview: {
    host: process.env.VITE_HOST || '127.0.0.1',
    port: 4173,
    ...(httpsConfig ? { https: httpsConfig } : {}),
    proxy: apiProxy
  }
});
