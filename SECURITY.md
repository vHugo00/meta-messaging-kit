# Security

## Reporting a vulnerability

Do not open a public issue. Use
[Report a vulnerability](https://github.com/vHugo00/meta-messaging-kit/security/advisories/new),
which only the maintainer can read. Pode escrever em português.

Say which package it is in, how to reproduce it and what someone could do with it. Never send a
real token, App Secret or customer data: use placeholders.

This is a project kept by one person, so there is no promised deadline. Fixes go to `main` and
to the changelog.

## What is covered

- `packages/core` and `packages/server`, in the latest version of `main`.
- Limits the example already declares are not vulnerabilities: the API key in the bundle of the
  web example, the lack of users and of rate limiting. The list is in
  [`packages/server/README.md`](packages/server/README.md).
- A flaw in Meta's own platform goes to [Meta Bug Bounty](https://bugbounty.meta.com/).

If you leaked a token or the App Secret of your app, revoke it in Meta's dashboard first.
