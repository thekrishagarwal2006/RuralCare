import fs from 'fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const keyPath = process.env.VITE_SSL_KEY;
const certPath = process.env.VITE_SSL_CERT;
const httpsConfig =
  keyPath && certPath && fs.existsSync(keyPath) && fs.existsSync(certPath)
    ? {
        key: fs.readFileSync(keyPath),
        cert: fs.readFileSync(certPath),
      }
    : undefined;

const backendTarget = process.env.VITE_BACKEND_TARGET || 'http://127.0.0.1:8001';
const wsTarget = backendTarget.replace(/^http/, 'ws');

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    https: httpsConfig,
    proxy: {
      '/api': {
        target: backendTarget,
        changeOrigin: true,
      },
      '/health': {
        target: backendTarget,
        changeOrigin: true,
      },
      '/ws': {
        target: wsTarget,
        ws: true,
      },
    },
  },
});
