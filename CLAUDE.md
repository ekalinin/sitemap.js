# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

sitemap.js is a TypeScript library and CLI tool for generating sitemap XML files compliant with the sitemaps.org protocol. It supports streaming large datasets, handles sitemap indexes for >50k URLs, and includes parsers for reading existing sitemaps.

## When Making Changes

### Where to Add New Code

- **New video, image or news field?** → Add to [lib/types.ts](lib/types.ts), then add its row to [lib/item-fields.ts](lib/item-fields.ts). See the `add-sitemap-field` skill, which also covers `<url>`-level fields
- **New constant or limit?** → Add to [lib/constants.ts](lib/constants.ts) (import from here everywhere)
- **New type guard, or validation logic in a function with another name?** → Add to [lib/validation.ts](lib/validation.ts). Lint recognizes only names such as `isValidDate` and `validateDate`
- **New utility function?** → Add to [lib/utils.ts](lib/utils.ts)
- **New logging helper?** → Add to [lib/logger.ts](lib/logger.ts), not utils.ts
- **New error class?** → Add to [lib/errors.ts](lib/errors.ts)
- **New public API?** → Export from [index.ts](index.ts)

### Common Pitfalls to Avoid

1. **DON'T duplicate constants** - Always import from [lib/constants.ts](lib/constants.ts)
2. **DON'T break backward compatibility** - Use re-exports if moving code between files
3. **DO update [index.ts](index.ts)** if adding new public API functions or types. It lists the public types from `lib/types.ts` by name, so a new type stays internal until you add it there

### Rules that a check enforces

| Rule | Enforced by |
| --- | --- |
| Connect streams with `pipeline()`, not `.pipe()`. To return the last stream, use `pipeInto()` from [lib/utils.ts](lib/utils.ts) | `npm run lint` |
| Handle the error in a `pipeline()` callback. Lint catches only an inline callback with no parameters, an empty body, or `undefined` as its whole body | `npm run lint` |
| Report a stream error through the callback or `destroy(err)`, not `emit('error')` | `npm run lint` |
| Copy `opts` with `super({ ...opts, objectMode: true })`, not `opts.objectMode = true` or `Object.assign(opts, ...)` | `npm run lint`, [tests/sitemap-shape.test.ts](tests/sitemap-shape.test.ts) |
| Declare exported interfaces, type aliases and enums in [lib/types.ts](lib/types.ts). Another file can still export the name with `export type { Name }`. Lint misses a type that one statement declares and another exports | `npm run lint` |
| Declare functions named `isValid...` or `validate...` in [lib/validation.ts](lib/validation.ts). Lint misses class methods | `npm run lint` |
| In [lib/types.ts](lib/types.ts), import with `import type` only, so that it loads no other module | `npm run lint` |
| Import only from earlier in this order: `types`, `constants` and `errors`, `logger`, `validation`, `sitemap-xml`, `utils`, then every other file in `lib/`. Lint misses `import()`, and a cycle between files in the last group | `npm run lint` |
| Give each field and attribute in `VideoItem`, `Img` and `NewsItem` one row in [lib/item-fields.ts](lib/item-fields.ts) that fits its type. The writer and the parser both use that row | `npm run build`, [tests/item-fields.types.ts](tests/item-fields.types.ts) |
| Where a row in [lib/item-fields.ts](lib/item-fields.ts) limits the length of text, report the same limit in `validateSMIOptions`. Take both from `LIMITS` | [tests/field-rules.test.ts](tests/field-rules.test.ts) |
| End relative imports with `.js`: `import { foo } from './types.js'` | `npm run build` |

The rules for streams and options cover `lib/` and `cli.ts`. The rules for where code goes cover only `lib/`. If a line is a correct exception, disable the rule for that line and give the reason after `--`.

## Key Patterns

### Stream Creation
Always create a new stream instance per operation. Streams cannot be reused.

```typescript
const stream = new SitemapStream({ hostname: 'https://example.com' });
stream.write({ url: '/page' });
stream.end();
```

### Memory Management
For large datasets, connect streams with `pipeline()` rather than collecting all data in memory:

```typescript
// Good - streams through
await pipeline(lineSeparatedURLsToSitemapOptions(readStream), sitemapStream, outputStream);

// Bad - loads everything into memory
const allUrls = await readAllUrls();
allUrls.forEach(url => stream.write(url));
```

### Error Levels
Control validation strictness with `ErrorLevel`:
- `SILENT`: Skip validation (fastest, use in production if data is pre-validated)
- `WARN`: Log warnings (default, good for development)
- `THROW`: Throw on invalid data (strict mode, good for testing)

### Performance
`npm run test:perf` (`tests/perf.mjs`) has known methodology bugs; don't trust its numbers for before/after comparisons. See [docs/performance/methodology-review.md](docs/performance/methodology-review.md) for the issues and [docs/performance/measurement-plan.md](docs/performance/measurement-plan.md) for the metrics and the replacement harness.

## Package Distribution

The package is ESM-only, with `"type": "module"` in package.json. There is no
CommonJS build: `require('sitemap')` works only on Node versions with built-in
`require(esm)` support, which needs 22.12. The floor is 22.22.1 because the dev toolchain
(`lint-staged` 17) requires it.

- **ESM**: `dist/index.js` (ES modules)
- **Types**: `dist/index.d.ts` (TypeScript definitions)
- **Binary**: `dist/cli.js` (ESM-only CLI, executable via `npx sitemap`)
- **Engines**: Node.js >=22.22.1, npm >=10.8.2

## Architecture Decisions

### Why This File Structure?

The codebase is organized around **separation of concerns** and **single source of truth** principles:

1. **Types in [lib/types.ts](lib/types.ts)**: All interfaces and enums live here, with NO implementation code. This makes types easy to find and prevents circular dependencies.

2. **Constants in [lib/constants.ts](lib/constants.ts)**: All shared constants (limits, regexes) defined once. This prevents inconsistencies where different files use different values.

3. **Validation in [lib/validation.ts](lib/validation.ts)**: All validation logic centralized. Easy to find, test, and maintain security rules.

4. **Fields in [lib/item-fields.ts](lib/item-fields.ts)**: One row says how a video, image or news field is written and parsed, so the writer and the parser cannot disagree about which fields exist.

5. **Clear file boundaries**: Each file has ONE responsibility. You know exactly where to look for specific functionality.

### Key Principles

- **Single Source of Truth**: Constants and validation logic exist in exactly one place
- **No Duplication**: Import shared code rather than copying it
- **Backward Compatibility**: Use re-exports when moving code between files to avoid breaking changes
- **Types Separate from Implementation**: [lib/types.ts](lib/types.ts) contains only type definitions
- **Security First**: All validation and limits are centralized for consistent security enforcement

### Benefits of This Organization

- **Discoverability**: Developers know exactly where to look for types, constants, or validation
- **Maintainability**: Changes to limits or validation only require editing one file
- **Consistency**: Importing from a single source prevents different parts of the code using different limits
- **Testing**: Centralized validation makes it easy to write comprehensive security tests
- **Refactoring**: Clear boundaries make it safe to refactor without affecting other modules

## Agent skills

### Issue tracker

Issues live in [ekalinin/sitemap.js](https://github.com/ekalinin/sitemap.js) GitHub Issues, managed via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context — one `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
