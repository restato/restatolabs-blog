import { defineCollection, z } from 'astro:content';

/** The same slug shape `src/lib/blogTranslations.ts` routes on. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/**
 * The only collection this repository defines. Editorial provenance fields are
 * required so every migrated post records the review it passed and the exact
 * `restato/restato.github.io` commit it came from.
 *
 * `lang` and `translationKey` are part of the schema rather than inferred from
 * the storage path because `src/lib/blogRoutes.ts` checks a document's declared
 * locale and translation key against where it is stored. A schema that dropped
 * them would silently disarm those checks: an unknown key is stripped by Zod,
 * not reported, so a mislabelled translation would publish as a valid one.
 */
const blog = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.date(),
    tags: z.array(z.string()).default([]),
    image: z.string().optional(),
    lang: z.enum(['en', 'ko']),
    translationKey: z.string().regex(SLUG).nullable().default(null),
    draft: z.boolean().default(false),
    editorialStatus: z.enum(['reviewed', 'verified']),
    sourceCommit: z.string().regex(/^[a-f0-9]{40}$/u),
    maintenanceStatus: z.enum(['current', 'historical']),
  }),
});

export const collections = { blog };
