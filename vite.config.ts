import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  base: './', // the pages work in any folder of a host
  build: {
    outDir: 'dist/app',
    assetsInlineLimit: 0, // a data: address would be refused by the Content-Security-Policy
    rolldownOptions: { input: ['index.html', 'demo.html'] },
  },
});
