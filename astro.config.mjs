import mdx from '@astrojs/mdx';
import tailwind from '@astrojs/tailwind';
import { defineConfig } from 'astro/config';

/**
 * Wraps every article table in a focusable scroll container.
 *
 * A wide table has to scroll on a narrow screen, but a scrollable region that
 * cannot be focused is unreachable by keyboard: a reader who cannot use a
 * pointer simply cannot see the right-hand columns. `tabindex="0"` on the
 * wrapper is what makes it reachable, and moving the overflow off the table
 * itself lets the table keep `display: table` — a `display: block` table is no
 * longer exposed to a screen reader as a table at all.
 *
 * Written here rather than pulled in as a dependency: it is a dozen lines, and
 * the alternative is another package in the supply chain of a blog.
 */
function rehypeScrollableTables() {
  return (tree) => {
    const visit = (node) => {
      if (!Array.isArray(node.children)) return;

      node.children = node.children.map((child) => {
        visit(child);
        if (child.type !== 'element' || child.tagName !== 'table') return child;

        return {
          type: 'element',
          tagName: 'div',
          properties: { className: ['table-scroll'], tabIndex: 0 },
          children: [child],
        };
      });
    };

    visit(tree);
  };
}

export default defineConfig({
  site: 'https://blog.restatolabs.com',
  output: 'static',
  // `src/styles/global.css` states the Tailwind directives itself, so the
  // design tokens and the preflight reset land in one deterministic order
  // instead of two independently injected stylesheets.
  integrations: [mdx(), tailwind({ applyBaseStyles: false })],
  markdown: {
    rehypePlugins: [rehypeScrollableTables],
    shikiConfig: {
      theme: 'github-dark',
      wrap: true,
    },
  },
});
