# Meta Messaging Kit

> `AGENTS.md` is the single source of agent instructions for this repository (`CLAUDE.md` imports `@AGENTS.md`; always edit `AGENTS.md`). Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [SECURITY.md](./SECURITY.md) before opening pull requests or triaging security reports.

## About this repository
Open-source TypeScript reference library (`packages/core`), server implementation (`packages/server`), and bilingual production guide (`docs/` in Brazilian Portuguese and `docs/en/` in English) for building reliable integrations on Meta's messaging platforms.

## Philosophy
Keep abstractions minimal, explicit, and unsurprising. Separate pure protocol logic from transport and storage concerns. Distinguish clearly between behavior verified in production, behavior documented by Meta, and choices specific to this kit. Treat these rules as strong defaults; if a task conflicts with one, raise it explicitly before breaking it.

## Four ways to hurt yourself here
1. **Skipping `pnpm build` before `typecheck` or `test`.** `packages/server` imports the compiled output of `packages/core`. Running `pnpm typecheck` or `pnpm test` against stale build artifacts produces false passes or confusing errors.
2. **Leaking real account identifiers or payloads.** Never put real App IDs, WABA IDs, Page IDs, phone numbers, domains, tokens, emails, company names, or raw captured webhook payloads anywhere in code, fixtures, tests, docs, commits, or screenshots. Hand-craft fixtures from documented shapes using obvious placeholders (`YOUR_APP_ID`, `15551234567`, `example.com`).
3. **Editing an already-published SQL migration.** Database changes in `packages/server/migrations/` always go into a new migration file; editing a shipped migration breaks existing installations silently.
4. **Updating only one language of the guide or using dashes.** Every change to `docs/` (pt-BR) ships with the matching change in `docs/en/` (English) in the same pull request. Never use the em dash or the en dash anywhere in code or prose; use commas, colons, periods, or parentheses.

## Hit every surface
Before calling any change done, verify:
- **Core + Server + Docs parity:** if behavior changes in `packages/core` or `packages/server`, add or update tests, update both `docs/` and `docs/en/` when documented behavior changes, and add a line to [CHANGELOG.md](./CHANGELOG.md) when library consumers are affected.
- **Process hygiene:** never kill processes by pattern (`pkill -f` / `pgrep`), and run heavy full-workspace checks politely on shared machines.

## Where code lives
- `packages/core` - pure TypeScript core library, published to npm via trusted publishing (`publish.yml` on tag `core-vX.Y.Z`, no stored npm token).
- `packages/server` - HTTP webhook/server layer and PostgreSQL integration (`migrations/`; integration tests require PostgreSQL, see `packages/server/README.md`).
- `docs/` and `docs/en/` - full engineering guide in Brazilian Portuguese and English.

## How agents work here
- **Repository and package manager:** `github.com/vHugo00/meta-messaging-kit` · default branch `main` · **pnpm workspaces** (`pnpm@12`, Biome for lint/format).
- **Verification order (must match CI before pushing):**
  1. `pnpm lint`
  2. `pnpm build`
  3. `pnpm typecheck`
  4. `pnpm test`
- **Workflow:** small, single-concern pull requests (separate refactors from fixes/features). Conventional Commits in English (`fix(core): ...`, `docs: ...`). Never push directly to `main` or publish tags without explicit maintainer instruction.

## Taste
- Code, identifiers, commits, and comments in English.
- Default to no comments: write a short comment (1 to 4 lines) only for non-obvious Meta platform quirks ("Meta sends X when Y happens, so we handle Z").
- Strict TypeScript, inferred types where clear, zero `any`, and zero em dashes or en dashes.
