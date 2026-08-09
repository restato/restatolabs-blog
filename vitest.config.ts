/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { getViteConfig } from 'astro/config';

/**
 * Astro's Vite config rather than a bare one, so a test can import an `.astro`
 * component and render it through the container API. Without the Astro plugin
 * a `.astro` file is not transformable, and the rendered-HTML checks could only
 * ever have been source-text checks.
 */
export default getViteConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['{src,scripts}/**/*.test.ts'],
  },
});
