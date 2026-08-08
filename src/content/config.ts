import { defineCollection, z } from 'astro:content';

/**
 * The only collection this repository defines. Editorial provenance fields are
 * required so every migrated post records the review it passed and the exact
 * `restato/restato.github.io` commit it came from.
 */
const blog = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.date(),
    tags: z.array(z.string()).default([]),
    image: z.string().optional(),
    draft: z.boolean().default(false),
    editorialStatus: z.enum(['reviewed', 'verified']),
    sourceCommit: z.string().regex(/^[a-f0-9]{40}$/u),
    maintenanceStatus: z.enum(['current', 'historical']),
  }),
});

export const collections = { blog };
