import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3001';
const dataMode = process.env.VITE_DATA_MODE === 'api' ? 'api' : 'sample';
const modeRuntimeTarget = path.resolve(__dirname, `src/data/modeRuntime.${dataMode}.ts`);

const SHARED_PUBLIC_ENTRIES = ['favicon.svg', 'textures', 'audio'] as const;
const SAMPLE_ONLY_PUBLIC_ENTRIES = ['media'] as const;

function copyEntryRecursive(src: string, dest: string) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const child of fs.readdirSync(src)) {
      copyEntryRecursive(path.join(src, child), path.join(dest, child));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function momentsPublicAssetsPlugin() {
  const publicRoot = path.resolve(__dirname, 'public');
  return {
    name: 'moments-public-assets-isolation',
    apply: 'build' as const,
    writeBundle(outputOptions: { dir?: string }) {
      const outDir = outputOptions.dir
        ? path.resolve(outputOptions.dir)
        : path.resolve(__dirname, 'dist');
      const entries: readonly string[] =
        dataMode === 'api'
          ? SHARED_PUBLIC_ENTRIES
          : [...SHARED_PUBLIC_ENTRIES, ...SAMPLE_ONLY_PUBLIC_ENTRIES];

      for (const entry of entries) {
        copyEntryRecursive(path.join(publicRoot, entry), path.join(outDir, entry));
      }
    },
  };
}

function momentsDataModePlugin() {
  return {
    name: 'moments-data-mode-runtime',
    enforce: 'pre' as const,
    resolveId(source: string, importer?: string) {
      if (!importer) return null;
      if (source === './modeRuntime' || source.endsWith('/data/modeRuntime')) {
        return modeRuntimeTarget;
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [momentsDataModePlugin(), momentsPublicAssetsPlugin(), react()],
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/media/derivatives': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/media/originals': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/media/audio': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
  preview: {
    port: 4173,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/media/derivatives': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/media/originals': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/media/audio': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 800,
    copyPublicDir: false,
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/three/') || id.includes('\\three\\')) return 'vendor-three';
          if (id.includes('/gsap/') || id.includes('\\gsap\\')) return 'vendor-gsap';
          if (id.includes('/photoswipe/') || id.includes('\\photoswipe\\')) return 'vendor-photoswipe';
          if (id.includes('/@tanstack/') || id.includes('\\@tanstack\\')) return 'vendor-query';
          if (
            id.includes('/react/') ||
            id.includes('\\react\\') ||
            id.includes('/react-dom/') ||
            id.includes('\\react-dom\\') ||
            id.includes('/react-router/') ||
            id.includes('\\react-router\\') ||
            id.includes('/scheduler/') ||
            id.includes('\\scheduler\\')
          ) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'shared/**/*.test.ts'],
  },
} as any);
