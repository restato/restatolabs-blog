import mdx from '@astrojs/mdx';
import tailwind from '@astrojs/tailwind';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://blog.restatolabs.com',
  output: 'static',
  // `src/styles/global.css` states the Tailwind directives itself, so the
  // design tokens and the preflight reset land in one deterministic order
  // instead of two independently injected stylesheets.
  integrations: [mdx(), tailwind({ applyBaseStyles: false })],
  markdown: {
    shikiConfig: {
      theme: 'github-dark',
      wrap: true,
    },
  },
});
