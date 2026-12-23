import { defineConfig } from 'vite';

// Relative asset paths, so the built game works from any folder
// (GitHub Pages serves it at /pinball/).
export default defineConfig({
  base: './',
});
