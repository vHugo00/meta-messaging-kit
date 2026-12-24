# Contributing

Thanks for helping. A few rules keep this repository useful as a reference.

## Before you start

- Open an issue before a large change (a new module, a changed public API, a restructured
  chapter). A short discussion first saves a rejected pull request.
- Small fixes, a wrong error code, a broken link or a typo can go straight to a pull request.

## Pull requests

- Keep them small and about one thing. A fix and a refactor are two pull requests.
- Tests green. Run these from the repository root before pushing, in the order the CI does:

  ```sh
  pnpm lint
  pnpm build        # the server imports the compiled core
  pnpm typecheck
  pnpm test
  ```

  The server integration tests need PostgreSQL; see
  [`packages/server/README.md`](packages/server/README.md).
- A change in behaviour comes with a test, and with the matching change in `docs/` when the
  guide describes that behaviour.
- A change in the database is a new file in `packages/server/migrations/`. A file that was
  already published is not edited: whoever ran it would never get the change.
- A change that users of the library notice gets a line in [`CHANGELOG.md`](CHANGELOG.md).
- Commit messages follow Conventional Commits (`fix(core): ...`, `docs: ...`).

## Fixtures and examples

- No real IDs, tokens or phone numbers, anywhere: not in fixtures, tests, docs, commit
  messages or screenshots. That covers App IDs, WABA IDs, Page IDs, configuration IDs,
  domains, emails and names of people or companies.
- Use obvious placeholders: `YOUR_APP_ID`, `15551234567`, `example.com`.
- Write fixtures by hand from the documented shape. Do not paste a payload captured from a
  real account.

## Style

- Code, identifiers and comments in English. The guide exists in Brazilian
  Portuguese (`docs/`) and in English (`docs/en/`). A change in one goes into the other in the
  same pull request. If you only write one of the two languages, say so and we translate it.
- Comments only for Meta behaviour that is not obvious ("Meta does X, so we do Y").
- Never use the em dash, and not the en dash either. Use a comma, a colon or a period.
- In the guide, keep the difference visible between what was seen in production, what comes
  from Meta's documentation and what this kit's code does. Do not state as experience
  something that was only read.

## Releasing the core

1. In a pull request, raise `version` in `packages/core/package.json`, date the entry in
   `CHANGELOG.md` and update the version in `README.md`.
2. After the merge, tag that commit on `main` and push the tag:
   `git tag core-vX.Y.Z && git push origin core-vX.Y.Z`.

[`publish.yml`](.github/workflows/publish.yml) checks, packs and publishes to npm through trusted
publishing. No npm token is stored anywhere.

## Security

Do not open a public issue for a vulnerability. See [`SECURITY.md`](SECURITY.md).
