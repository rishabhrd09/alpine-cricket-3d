import { defineConfig } from 'vite';

// One bundle serves both targets: `dist-web/` is the browser build and the front end Tauri packages for desktop.
// Relative base so it runs from any folder, from a static host and from the desktop shell's custom protocol.
export default defineConfig({
  base: './',
  clearScreen: false,
  server: { port: 5173, strictPort: true, host: process.env.TAURI_DEV_HOST || 'localhost', watch: { ignored: ['**/src-tauri/**'] } },
  worker: { format: 'es' },
  build: {
    outDir: 'dist-web',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 1800,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: { main: 'index.html' },
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three/')) return 'three';
          if (id.includes('node_modules/postprocessing') || id.includes('node_modules/n8ao')) return 'post';
          return undefined;
        },
      },
    },
  },
});
