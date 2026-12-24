[Português](../README.md) · English

# Guide to Meta's official messaging APIs

This guide is for anyone connecting official WhatsApp, Instagram and Messenger to their own system for the first time. It covers the whole path: creating the app, asking for the right permissions, passing App Review, receiving webhooks without losing messages, sending without being refused, and keeping everything running.

The content comes from a customer service system in production, which went through all of this between May and December 2026, with an App Review rejection, a number that went silent, a token that expired and a template that was refused. What went wrong is written here with the cause and the way out.

## How to read it

Three kinds of passage appear in the guide. It is worth knowing the difference, because Meta changes the rules often.

| Passage | What it means |
|---|---|
| Normal text, in the first person ("in our case", "we measured") | It really happened in the source system. Dates appear as month and year. |
| Block that starts with **From the documentation** | It comes from Meta's public documentation and was not proven by us in production. Check the official source before relying on it. |
| The sentence "this guide has no first-hand account of this step" | We went through the step, but the detail was not recorded. We would rather say so than make it up. |

The deadlines, prices and limits mentioned are the ones we saw on the date given. Nothing here is a promise of approval or of timing: Meta decides.

## Chapters

| No. | Chapter | What it is for |
|---|---|---|
| 01 | [Overview and which API to choose](01-overview.md) | Understand the three channels, how they differ from unofficial libraries, and how long the process takes |
| 02 | [Create the app and the products](02-create-the-app.md) | Set up the app in the dashboard, with the fields Meta asks for later |
| 03 | [Business verification and advanced access](03-verification-and-advanced-access.md) | Know what standard access does not let you do |
| 04 | [Become a Tech Provider](04-tech-provider.md) | Serve customer numbers in their account, not in yours |
| 05 | [Permissions](05-permissions.md) | Each permission, the call that uses it, and what not to request |
| 06 | [App Review](06-app-review.md) | Texts, video scene by scene, test account, real rejections |
| 07 | [Webhooks](07-webhooks.md) | Verification, signature, fields per product, queue and duplicates |
| 08 | [WhatsApp: connect the number](08-whatsapp-connection.md) | Embedded Signup, registration and PIN, coexistence, migration |
| 09 | [WhatsApp: messages, media and number health](09-whatsapp-messages.md) | Types received, sending, status, limits and quality |
| 10 | [WhatsApp: templates and pricing](10-whatsapp-templates-and-pricing.md) | Categories, review, template errors and how to read the charges |
| 11 | [Instagram](11-instagram.md) | Connection through the Page, events, sending and limits |
| 12 | [Messenger](12-messenger.md) | Page connection, events and sending |
| 13 | [24 hour window and tags](13-24-hour-window.md) | When you can reply and what to do outside the window |
| 14 | [Tokens](14-tokens.md) | Types, 60 day validity, renewal and storage |
| 15 | [Common Graph errors](15-errors.md) | Table of codes with the real meaning and what to do |
| 16 | [Compliance](16-compliance.md) | Deauthorization, data deletion, privacy and LGPD, Brazil's data protection law |
| 17 | [Production checklist](17-production-checklist.md) | The list to check before turning it on for customers |

## Suggested order

1. Read all of chapter 01 before opening Meta's dashboard.
2. Do chapters 02 to 04 in order. Business verification takes time and does not depend on code: start with it.
3. Read 05 and 06 together, before writing the connection screen. App Review evaluates the screen, so it needs to be built from the start the way the reviewer expects.
4. Chapters 07 to 15 go along with development.
5. Chapters 16 and 17 close things out before you go to production.

## How it relates to the kit's code

The guide refers to the modules of the `core` package by name, and to the examples in the `server` and `web` packages. Where a rule has a matching point in the code, the chapter links to the file and gives the function name, in a passage that starts with **What this kit does**. Anything outside those passages is an account of the source system or Meta documentation, and may not be in the example code.

| `core` module | File | Chapter |
|---|---|---|
| `signature` | [`packages/core/src/signature.ts`](../../packages/core/src/signature.ts) | 07 |
| `oauth` | [`packages/core/src/oauth.ts`](../../packages/core/src/oauth.ts) | 05, 11, 14 |
| `graph` | [`packages/core/src/graph.ts`](../../packages/core/src/graph.ts) | 14, 15 |
| `errors` | [`packages/core/src/errors.ts`](../../packages/core/src/errors.ts) | 15 |
| `whatsapp` | [`packages/core/src/whatsapp/`](../../packages/core/src/whatsapp/index.ts) | 08, 09, 10 |
| `instagram` | [`packages/core/src/instagram.ts`](../../packages/core/src/instagram.ts) and [`packages/core/src/pages/`](../../packages/core/src/pages/connection.ts) | 11 |
| `messenger` | [`packages/core/src/messenger.ts`](../../packages/core/src/messenger.ts) and [`packages/core/src/pages/`](../../packages/core/src/pages/connection.ts) | 12 |
| `window` | [`packages/core/src/window.ts`](../../packages/core/src/window.ts) | 13 |
| `tokens` | [`packages/core/src/tokens.ts`](../../packages/core/src/tokens.ts) | 14 |
| `compliance` | [`packages/core/src/compliance.ts`](../../packages/core/src/compliance.ts) | 16 |

Instagram and Messenger share the same code, in the `pages/` folder: connection, sending and webhook parsing. The `instagram` and `messenger` modules only fix the channel.

Both examples have their own README: [`packages/server/README.md`](../../packages/server/README.md) (routes, tables, how to run it) and [`packages/web/README.md`](../../packages/web/README.md). The one for `core` is in [`packages/core/README.md`](../../packages/core/README.md). What the example server leaves out is listed at the end of [chapter 17](17-production-checklist.md).

## Conventions in the examples

- `YOUR_APP_ID`, `YOUR_APP_SECRET`, `YOUR_TOKEN`, `WABA_ID`, `PHONE_NUMBER_ID`, `PAGE_ID` and `CONFIGURATION_ID` are placeholders. Replace them with your own.
- `15551234567` is an example phone number and `example.com` is an example domain.
- `vXX.0` is the Graph API version. In the kit it is a single constant (`GRAPH_API_VERSION`). In the source system we used `v25.0`.
- Tokens never go in the URL in the examples: they go in the `Authorization: Bearer` header. The exceptions are the code exchange calls, where Meta itself documents the app secret in the query, and `debug_token`, which takes the token being checked there. Chapter 14 explains the precaution.
