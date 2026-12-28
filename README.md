<img src="docs/images/cover.jpg" alt="meta-messaging-kit: the official Meta APIs, from the webhook to the reply. 3D logos of WhatsApp, Messenger, Instagram and Facebook.">

# meta-messaging-kit

[![CI](https://github.com/vHugo00/meta-messaging-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/vHugo00/meta-messaging-kit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@meta-messaging-kit/core?color=2b7bff)](https://www.npmjs.com/package/@meta-messaging-kit/core)
[![MIT license](https://img.shields.io/badge/license-MIT-25d366)](LICENSE)

A reference for the official Meta messaging APIs: WhatsApp Cloud API, Instagram Messaging
through a Facebook Page, and Messenger. The knowledge comes from a system that runs these
three channels in production; the code was rewritten from scratch for this repository, as a
small library plus two runnable examples, next to a written guide to the whole process.

The guide is available in [English](docs/en/README.md) and [Português](docs/README.md).

<img src="docs/images/message-path.svg" width="100%" alt="Animation: messages from WhatsApp, Instagram and Messenger and comments from Facebook enter the kit, which checks the signature, drops repeats and keeps them in order before your app gets them. The answers go back the same way.">

## Why it exists

Sending the first message takes an afternoon with the official quickstarts. What takes months
is everything around it, and that part is not in them:

- App Review: what to write, what the video has to show, and why submissions get rejected.
- Permissions: which ones each call needs, and which ones not to ask for.
- Webhooks done right: signature over the raw bytes, store before answering 200,
  deduplication, events arriving out of order.
- Tokens: which kind you are holding, when it dies, how to renew it without taking healthy
  connections down, and how to keep it out of logs.
- The 24 hour window, per channel, and what is allowed outside it.
- Error codes: the same number means different things depending on channel and operation.

## What is inside

| Package | What it is |
|---|---|
| [`packages/core`](packages/core/README.md) | Pure library with zero runtime dependencies (only `fetch` and Web Crypto): signature checks, OAuth state, typed Graph client, error catalogue, webhook parsers, payload builders, window and token rules, compliance callbacks |
| [`packages/server`](packages/server/README.md) | Runnable example with Fastify and PostgreSQL: durable inbox, per conversation ordering, outbox with idempotency keys, connections that stop and come back, encrypted token vault, OAuth and compliance routes |
| [`packages/web`](packages/web/README.md) | One page React example: WhatsApp Embedded Signup, the Page login with the choice of Pages, and what to do when an account stops |

The web example, with made up accounts. The line is cut where messages stop:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="packages/web/images/connections-dark.png">
  <img src="packages/web/images/connections-light.png" width="440" alt="The web example with four accounts. A WhatsApp number and a Messenger Page are connected, a second WhatsApp number has its templates on hold because of the payment, and an Instagram account needs a new login.">
</picture>

## The guide

Seventeen chapters, written in the first person. They separate what happened in production from
what only comes from Meta's documentation. Start at [`docs/en/README.md`](docs/en/README.md).

To create the app step by step, with the traps of a real test, read the walkthroughs on my blog (in
Portuguese): [WhatsApp](https://vhugo.com.br/blog/criar-app-meta-whatsapp/),
[Instagram](https://vhugo.com.br/blog/criar-app-meta-instagram/) and
[Messenger](https://vhugo.com.br/blog/criar-app-meta-messenger/).

| No. | Chapter |
|---|---|
| 01 | [Overview and which API to choose](docs/en/01-overview.md) |
| 02 | [Create the app and the products](docs/en/02-create-the-app.md) |
| 03 | [Business verification and advanced access](docs/en/03-verification-and-advanced-access.md) |
| 04 | [Become a Tech Provider](docs/en/04-tech-provider.md) |
| 05 | [Permissions](docs/en/05-permissions.md) |
| 06 | [App Review](docs/en/06-app-review.md) |
| 07 | [Webhooks](docs/en/07-webhooks.md) |
| 08 | [WhatsApp: connect the number](docs/en/08-whatsapp-connection.md) |
| 09 | [WhatsApp: messages, media and number health](docs/en/09-whatsapp-messages.md) |
| 10 | [WhatsApp: templates and pricing](docs/en/10-whatsapp-templates-and-pricing.md) |
| 11 | [Instagram](docs/en/11-instagram.md) |
| 12 | [Messenger](docs/en/12-messenger.md) |
| 13 | [24 hour window and tags](docs/en/13-24-hour-window.md) |
| 14 | [Tokens](docs/en/14-tokens.md) |
| 15 | [Common Graph errors](docs/en/15-errors.md) |
| 16 | [Compliance](docs/en/16-compliance.md) |
| 17 | [Production checklist](docs/en/17-production-checklist.md) |

**Em português:** o guia completo está em [`docs/README.md`](docs/README.md).

## Quick start

Requirements: Node 22.12 or newer (an even version), pnpm, Docker.

The server:

```sh
pnpm install
pnpm --filter @meta-messaging-kit/core build      # the server imports the built core

cd packages/server
cp .env.example .env                              # fill in the values, see the comments
docker compose up -d --wait                       # PostgreSQL on 127.0.0.1:54329
pnpm migrate                                      # applies migrations/*.sql
pnpm dev                                          # API and workers in one process
```

`curl http://127.0.0.1:3000/health` answers `{"ok":true}`.

The web example, with the server running:

```sh
cd packages/web
cp .env.example .env.local      # fill in the values
pnpm dev                        # http://localhost:5173
```

Meta only calls public HTTPS addresses and only supports the login on HTTPS domains, so real
flows need a tunnel for each one. The details are in
[`packages/server/README.md`](packages/server/README.md) and
[`packages/web/README.md`](packages/web/README.md).

## What it is not

- Not a wrapper around unofficial WhatsApp libraries. Nothing here automates WhatsApp Web or
  talks to anything but Meta's documented APIs.
- Not a hosted service and not a product. You run it, read it and adapt it.
- Not a shortcut through Meta. Business verification, App Review and Tech Provider approval
  are your job, and Meta decides. The guide tells you what to expect.

## Status and limits

The core is on npm as
[`@meta-messaging-kit/core`](https://www.npmjs.com/package/@meta-messaging-kit/core), version 0.3.0,
and is covered by unit tests with hand written fixtures; the server has
integration tests against PostgreSQL and a fake Graph API. No test in this repository calls
Meta.

The server is an example and says so about its limits:

- Sends are at least once. A crash between Meta accepting a message and the database commit
  sends that message again.
- Single tenant. Every row has an `account_id`, but there is one account.
- The example API key ends up in the browser bundle of the web example. Local use only.
- No media download route, no template management route, no alerting.

The full list is in [`packages/server/README.md`](packages/server/README.md) and at the end of
the [production checklist](docs/en/17-production-checklist.md).
Meta changes these APIs often: the Graph API version is pinned in one constant
(`GRAPH_API_VERSION`, currently `v25.0`), and dates in the guide say when something was seen.

## Contributing

Open an issue before a large change, and keep pull requests small.
The rest is in [`CONTRIBUTING.md`](CONTRIBUTING.md). Changes are listed in
[`CHANGELOG.md`](CHANGELOG.md), and vulnerabilities are reported as [`SECURITY.md`](SECURITY.md)
describes.

## License

[MIT](LICENSE)

This project is not affiliated with or endorsed by Meta. WhatsApp, Instagram, Messenger and
Facebook, and their logos, are trademarks of Meta. They appear here only to say which APIs the
kit works with, and the MIT license does not cover them.
