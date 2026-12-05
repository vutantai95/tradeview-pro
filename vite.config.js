import { defineConfig } from 'vite';

const YAHOO_PROXY = {
  target: 'https://query1.finance.yahoo.com',
  changeOrigin: true,
  rewrite: (path) => path.replace(/^\/api\/yahoo/, ''),
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json',
  },
};

export default defineConfig({
  base: './',
  server: {
    port: 5173,
    open: false,
    proxy: {
      '/api/yahoo': YAHOO_PROXY,
    },
  },
  preview: {
    proxy: {
      '/api/yahoo': YAHOO_PROXY,
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
