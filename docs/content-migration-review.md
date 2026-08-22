# Content migration review

## Review scope

This inventory was generated from the `restato/restato.github.io` Git repository at the exact commit `2b2e7bd75a6d9ca7d35d5aea1d03ac70f239b464`. The audit CLI read Git objects from that commit; the source checkout's working tree and local `HEAD` were not inputs.

The source snapshot contains 143 MDX documents: 116 English and 27 Korean. Every audit row has exactly one inventory entry, and there are no extra entries. This is an editorial migration plan for reviewer gating. It is not user approval, publication approval, or evidence that any target article has been published.

## Inventory counts

All counts in this document were calculated from `data/source-content-audit.json` and `data/content-migration.json` after generation.

| Measure | Count |
| --- | ---: |
| Source rows | 143 |
| English source rows | 116 |
| Korean source rows | 27 |
| `keep` | 68 |
| `merge` | 58 |
| `archive` | 5 |
| `remove` | 12 |
| `first-party` evidence | 25 |
| `primary-sourced` evidence | 55 |
| `weak` evidence | 63 |
| `reviewed` editorial status | 143 |
| `verified` editorial status | 0 |
| Distinct target topics | 55 |
| Distinct localized target URLs | 74 |

The 74 localized targets are 55 English URLs and 19 Korean URLs. Topic counting normalizes `/ko/<slug>/` to `/<slug>/`, so a bilingual topic is counted once.

## Initial editorial topics

The first review pass approved these 30 target slugs:

1. `/ai-gateway-streaming-transcription-guide/`
2. `/ai-sdk-7-production-agent-guide/`
3. `/align-astro-mdx-frontmatter-with-the-live-schema/`
4. `/arc-note-ad-supported-ai-tarot-case-study/`
5. `/astro-5-to-7-1-migration-audit/`
6. `/claude-code-comparison-guide/`
7. `/claude-code-context-model-cost-guide/`
8. `/claude-code-git-parallel-workflows/`
9. `/claude-code-hooks-mcp-automation/`
10. `/claude-code-permissions-security-guide/`
11. `/claude-code-setup-guide/`
12. `/claude-opus-5-migration-copilot-guide/`
13. `/enterprise-llm-model-selection-platform-strategy/`
14. `/eve-installable-agent-extensions-guide/`
15. `/gemini-3-6-flash-migration-guide/`
16. `/github-content-os-agent-skills-workflow/`
17. `/github-copilot-code-review-customization-guide/`
18. `/github-copilot-managed-settings-governance-guide/`
19. `/github-issues-agent-automation-controls-guide/`
20. `/github-models-retirement-migration-guide/`
21. `/gpt-5-6-sol-terra-luna-api-guide/`
22. `/mcp-2026-07-28-stateless-migration-guide/`
23. `/one-front-door-many-domain-agents-enterprise/`
24. `/openai-api-spend-limits-guide/`
25. `/vercel-ai-gateway-service-tiers-guide/`
26. `/vercel-blob-waf-security-guide/`
27. `/vercel-flags-rollout-audit-guide/`
28. `/vercel-sandbox-dashboard-incident-response-guide/`
29. `/vercel-workflow-30-minute-step-duration-guide/`
30. `/yolo-clover-detection-experiments/`

English targets use `https://blog.restatolabs.com/<slug>/`; Korean targets use `https://blog.restatolabs.com/ko/<slug>/`. No target retains `/blog/`.

## Second review pass

The first pass approved 30 topics and left 42 source documents unpublished. A
second pass reviewed those 42 against one question: does the document stand on
its own once `restato/restato.github.io` is retired? Twenty-five do, and they are
now `keep` entries with English targets. They are English-only, so the bilingual
topic count is unchanged.

Promoted in this pass:

1. `/ai-engineer-advertising-recommendation-systems/`
2. `/ai-engineer-data-engineering/`
3. `/ai-engineer-evaluation-safety/`
4. `/ai-engineer-foundational-ml-concepts/`
5. `/ai-engineer-graph-databases-ontology/`
6. `/ai-engineer-llm-application-architecture/`
7. `/ai-engineer-mlops-infrastructure/`
8. `/ai-engineer-search-information-retrieval/`
9. `/ai-engineer-vector-databases/`
10. `/autoresearch-practical-guide/`
11. `/commerce-ai-ml-high-impact-use-cases/`
12. `/commerce-review-ai-ml-use-cases-metrics-methodologies/`
13. `/gemma-4-comprehensive-guide/`
14. `/google-nanobanana-2-service-opportunities/`
15. `/humanizer-skill-guide/`
16. `/improving-ai-workflow-orchestration-prompts/`
17. `/installing-codex-superpowers-guide/`
18. `/korean-food-commerce-embedding-tokenizer-strategy/`
19. `/nanobanana-vs-nanobanana2-prompting-guide/`
20. `/non-technical-agent-golden-path/`
21. `/nvidia-vllm-openllm-compatibility-guide-qwen35-glm-deepseek-gemma/`
22. `/openllm-gpu-fundamentals-for-ai-ml-engineers/`
23. `/openllm-gpu-memory-training-serving-guide/`
24. `/posttraining-explained-for-developers/`
25. `/ui-ux-pro-max-skill-guide/`

Ten SVG diagrams referenced by those articles migrated with them into
`public/images/blog/`. No promoted document references the old origin or any
prohibited route namespace, which is why the release gate accepts them unchanged.

The remaining 17 stay unpublished, and the reason is the same in every case: the
document is about a surface this repository does not publish, or it is a short
site-maintenance note rather than an article. That covers the five `archive`
entries — early site history such as `building-blog-with-astro` and
`hello-vibe-coding` — and the twelve `remove` entries, which are game, tool and
chat implementation notes, thin one-fix posts, and personal collections.

Documents written to `restato/restato.github.io` after
`2b2e7bd75a6d9ca7d35d5aea1d03ac70f239b464` are out of scope for this inventory.
The 100-part `ai-dev-playbook-*` series on that repository's `master` is not
migrated: each entry is roughly 200 words of keyword listings, which is below the
editorial bar this blog is gated on.

## Claude Code consolidation

All 32 source basenames beginning with `claude-code-` are `merge` entries mapped to the six approved guide slugs. The rightmost count includes additional relevant sources whose basenames do not begin with `claude-code-`.

| Target | `claude-code-*` rows | All supporting rows |
| --- | ---: | ---: |
| `/claude-code-setup-guide/` | 8 | 9 |
| `/claude-code-permissions-security-guide/` | 2 | 3 |
| `/claude-code-context-model-cost-guide/` | 10 | 12 |
| `/claude-code-git-parallel-workflows/` | 3 | 7 |
| `/claude-code-hooks-mcp-automation/` | 6 | 7 |
| `/claude-code-comparison-guide/` | 3 | 4 |

The source grouping is:

- Setup: `claude-code-common-mistakes`, `claude-code-deep-dive`, `claude-code-design-consistency`, `claude-code-first-setup-guide`, `claude-code-installation-guide`, `claude-code-keyboard-shortcuts`, `claude-code-limitations`, and `claude-code-writing-claudemd`; `harness-engineering-guide-claude-code` also supports this target.
- Permissions and security: `claude-code-fix-anthropic-api-key-not-set` and `claude-code-permissions-explained`; `managing-claude-code-permissions` also supports this target.
- Context, model, and cost: `claude-code-compact-strategy`, `claude-code-fix-context-window-exceeded`, `claude-code-fix-rate-limit-exceeded`, `claude-code-fix-slow-responses`, `claude-code-fix-tool-execution-timeout`, `claude-code-fresh-context`, `claude-code-model-selection`, `claude-code-scripting-efficiency`, `claude-code-skills-token-saver`, and `claude-code-token-economy`; `optimizing-claude-code-skills-for-token-efficiency` and `saving-tokens-with-script-based-claude-code-skills` also support this target.
- Git and parallel work: `claude-code-git-workflows`, `claude-code-parallel-workflows`, and `claude-code-subagents-guide`; `building-a-smooth-git-workflow-with-claude-code`, `claude-worktree-parallel-sessions`, `parallel-claude-code-sessions-with-git-worktree`, and `safer-git-workflow-with-pr` also support this target.
- Hooks, MCP, and automation: `claude-code-github-actions`, `claude-code-headless-mode`, `claude-code-hooks-guide`, `claude-code-mcp-basics`, `claude-code-slash-commands`, and `claude-code-testing-automation`; `making-claude-code-hooks-smarter` also supports this target.
- Comparisons: `claude-code-companion-stack`, `claude-code-vs-cursor-comparison`, and `claude-code-vs-github-copilot`; `codex-vs-claude-code-model-speed-effort-guide` also supports this target.

The six Claude Code targets are intentionally merge-only. None of the fragmented sources is strong and current enough to be the unreviewed primary article. Each target therefore requires a fresh editorial structure, current official Anthropic research, hands-on verification, and explicit removal of obsolete commands, pricing, model names, permission modes, and product comparisons.

## Paired English and Korean units

The audit contains 19 stored English/Korean pairs (38 rows). Every pair is kept as one editorial unit with matching English and Korean slugs and reciprocal target shapes. No alternate is planned for a missing translation.

The paired keys are `ai-sdk-7-production-agent-guide`, `astro-5-to-7-1-migration-audit`, `claude-opus-5-migration-copilot-guide`, `eve-installable-agent-extensions-guide`, `gemini-3-6-flash-migration-guide`, `github-content-os-agent-skills-workflow`, `github-copilot-code-review-customization-guide`, `github-copilot-managed-settings-governance-guide`, `github-issues-agent-automation-controls-guide`, `github-models-retirement-migration-guide`, `gpt-5-6-sol-terra-luna-api-guide`, `mcp-2026-07-28-stateless-migration-guide`, `one-front-door-many-domain-agents-enterprise`, `openai-api-spend-limits-guide`, `vercel-ai-gateway-service-tiers-guide`, `vercel-blob-waf-security-guide`, `vercel-flags-rollout-audit-guide`, `vercel-sandbox-dashboard-incident-response-guide`, and `vercel-workflow-30-minute-step-duration-guide`.

English-only source material merged into a bilingual target contributes only to the English editorial plan. It does not create or imply an unreviewed Korean translation; the existing Korean source remains the Korean primary input.

## Thin-content review

Word count was used only to locate review candidates. Every decision was based on the actual MDX body, including claims, source links, code, product scope, and whether unique first-party evidence survived consolidation.

| Audit group | Total | Keep | Merge | Archive | Remove |
| --- | ---: | ---: | ---: | ---: | ---: |
| Under 300 whitespace-delimited words | 17 | 0 | 2 | 4 | 11 |
| 300–599 whitespace-delimited words | 14 | 1 | 12 | 1 | 0 |
| Under 600 whitespace-delimited words | 31 | 1 | 14 | 5 | 11 |

The one retained sub-600 source is `why-640-beat-768-in-yolo-training.mdx`. It contains a first-party 640-versus-768 experiment with reported mAP and recall results and becomes the primary source for `/yolo-clover-detection-experiments/`. Two related first-party YOLO sources merge into that target. Samples, quote or transcript collections, obsolete starter instructions, excluded game/tool/chat/application notes, unsupported rewrites, and speculative model guides were removed rather than padded. Legitimate early Restato routing, sitemap, and framework history was archived.

## Editorial interpretation

- `keep` means the source can anchor a distinct article after review; it does not waive fact checking or rewriting.
- `merge` preserves only unique, supportable material inside a stronger target. A merge target is not permission to copy unsupported claims from every contributing row.
- `archive` is limited to legitimate Restato history that is not part of the indexable launch.
- `remove` covers samples, third-party quote or transcript material, excluded product surfaces, obsolete instructions, promotional tool reviews, speculative claims, and unsourced broad tutorials.
- `first-party` is used only for Restato-owned implementation or experiment evidence. `primary-sourced` requires identifiable primary documentation or repositories. `weak` marks missing, derivative, speculative, or insufficient evidence.
- Every row remains `reviewed`; none is marked `verified` because this inventory review did not independently reproduce the article's technical claims.

## Assumptions and risks

- Product, price, retirement, model, protocol, and platform claims are time-sensitive. Primary sources must be checked again at drafting and immediately before publication.
- The six merge-only Claude Code targets carry the highest rewrite risk because most source fragments are weak and several commands or categorical capability claims are obsolete.
- Consolidated enterprise targets have many source inputs. Editors must preserve one reader intent, remove repeated architecture language, and distinguish vendor documentation from Restato conclusions.
- First-party articles still need supporting artifacts, reproducible procedures, or clearly scoped observational language before they can move from `reviewed` to `verified`.
- Archive and remove decisions describe migration intent only. Compatibility pages, noindex archives, deletion, redirects, and publication are later implementation steps.
- This review does not claim AdSense approval or that consolidation alone resolves the prior low-value-content rejection.
