import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    base: '/saraban/',
    plugins: [
      react(),
      {
        name: 'saraban-safe-fetch-shim',
        enforce: 'post',
        transform(code: string, id: string) {
          const normId = id.replace(/\\/g, '/').split('?')[0];
          if (
            !normId.includes('/src/') ||
            normId.includes('/node_modules/') ||
            normId.endsWith('/src/saraban/apiShim.ts') ||
            normId.endsWith('/src/saraban/server.ts') ||
            normId.endsWith('/src/utils/systemMetrics.ts')
          ) {
            return null;
          }
          if (!/\bfetch\s*\(/.test(code)) return null;
          const replaced = code.replace(/(?<![\w.$])fetch\s*\(/g, '(globalThis.__sarabanFetch||fetch)(');
          if (replaced === code) return null;
          return { code: replaced, map: null };
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(process.cwd(), 'dist');
          const srcAssets = path.resolve(process.cwd(), 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      manifest: true,
      outDir: 'dist',
      emptyOutDir: true,
      modulePreload: {
        polyfill: true,
        resolveDependencies: (_filename, deps) =>
          deps.filter((dep) => /\.(m?js|css)(\?|$)/i.test(dep)),
      },
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('/echarts') || id.includes('/zrender')) return 'vendor-echarts';
            if (id.includes('/recharts') || id.includes('/d3-')) return 'vendor-recharts';
            if (id.includes('/motion') || id.includes('/framer-motion')) return 'vendor-motion';
            if (id.includes('/lucide-react')) return 'vendor-icons';
            if (id.includes('/xlsx')) return 'vendor-xlsx';
            if (id.includes('/jspdf') || id.includes('/html2canvas') || id.includes('/pdf-lib')) return 'vendor-pdf';
            if (id.includes('/fabric')) return 'vendor-fabric';
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'vendor-react';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(process.cwd(), '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
