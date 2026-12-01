import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Wall photos are personal and gitignored, so the folder may be missing.
const photoDir = fileURLToPath(new URL('../../assets/bang/photos/', import.meta.url));
const photoFiles = existsSync(photoDir) ? readdirSync(photoDir).filter(file => file.endsWith('.webp')).sort().map(file => `/bang/photos/${file}`) : [];
function assetUrls(directory: string, extension: string) {
  const root = fileURLToPath(new URL(`../../assets${directory}`, import.meta.url));
  return readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith(extension))
    .map(file => directory + file.replaceAll('\\', '/'));
}

export default defineConfig({
  base: '/',
  define: {
    __PHOTO_FILES__: JSON.stringify(photoFiles),
    __SOUND_FILES__: JSON.stringify(assetUrls('/bang/', '.mp3')),
    __SCENE_FILES__: JSON.stringify(assetUrls('/bang/scene/', '.webp')),
  },
  build: { manifest: true, rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'router', test: /[\\/]node_modules[\\/]react-router[\\/]/ }] } } } },
  publicDir: '../../assets',
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/ws': { target: 'http://127.0.0.1:3000', ws: true },
      '/healthz': { target: 'http://127.0.0.1:3000' },
    },
  },
});
