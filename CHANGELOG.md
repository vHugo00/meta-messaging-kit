# Changelog

Follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the version is 0.x, a
minor version may change the public API.

## Unreleased

Tried with Meta's WhatsApp test number on 2026-12-28, with the published core 0.3.0: webhook
verification and signature, an inbound message, a send (accepted by the API and refused in the
webhook with `130497` for a Brazilian phone) and a system user token.

### Changed

- Docs: what the WhatsApp test number can show, and the two kinds of asset a system user needs.

## 0.3.0 (2026-12-28)

Tried with a real Meta app on 2026-12-28: Messenger (receiving, sending, comments, the private
reply and disconnecting) and Instagram through a Page (login, connecting, upload and
disconnecting). Not tried with Meta: edited messages, numbers kept in the WhatsApp Business app
(coexistence), and receiving from or sending to a person on Instagram.

### Added

- Docs: the whole guide in English, in `docs/en/`.
- Core: comments on Pages and on Instagram arrive as `comment` events. They used to be `unknown`.
- Core: `feed` is a known subscription field, and `INSTAGRAM_COMMENT_SCOPES` lists what comments need.
- Server: `PAGE_COMMENTS=true` asks Meta for comments, and `POST /comments/:id/private-reply` answers one in
  private and turns it into a conversation. Needs the migration `004_comments.sql`.
- Core: `readHistory` turns the `threads` of a `history` event into conversations.
- Core: `completeEmbeddedSignup` answers `onboardedAt`, and `requestBusinessAppSync` answers the
  `requestId` of Meta.
- Server: numbers that stay in the WhatsApp Business app (coexistence). It requests and imports
  contacts and chat history. Needs the migration `002_coexistence.sql`.
- Server: `POST /messages` takes buttons, lists, quick replies and cards.
- Server: on Instagram and Messenger a text above the limit goes in pieces, and a caption goes as a
  text after the file. The answer lists every message in `parts`.
- Server: finds the names of the contacts of Instagram and Messenger.
- Server: edited messages change in the database. Edits and reactions that arrive before their
  message wait for it. On Pages, Meta documents edits for Messenger only.
- Server: all of this needs the migration `003_pages_parity.sql`. Stop the old version before
  running it, because it cannot queue messages in the new schema.
- Web: asks whether the number stays on the phone, and shows how the import is going.
- Core: `classifyMetaError` knows three refusals of a private reply: `comment_already_replied`,
  `comment_not_repliable` and `comment_not_found`. The first two used to be `unknown`, which retries.
- Server: `PAGE_PORTFOLIOS=false` leaves `business_management` out of the Page login, for a test
  Page outside any portfolio. No effect with `META_PAGES_LOGIN_CONFIG_ID`.
- Docs: comments of a Page only arrive once the app is published, seen with a real Page.
- Docs: where the Instagram webhook lives in a dashboard built from use cases, and that comments
  need `instagram_manage_comments` added to the app.

### Changed

- Core: `buildButtons`, `buildList` and `buildCtaUrl` of WhatsApp throw on the documented limits of
  texts, titles, ids, headers and footers, and not only on some of them.
- Core: `MESSENGER_DEFAULT_FIELDS` includes `message_edits`. Pages already connected need to connect
  again to receive edits.

### Fixed

- Core: `getUserProfile` of Messenger looks at the participants of the conversation also when Meta
  answers a profile without a name.
- Core: the media files of the history arrive in another shape and came out as `unknown`. Now each
  one is a `history` event.

## 0.2.1 (2026-12-24)

No change in the code. First version published from GitHub Actions, with provenance.

## 0.2.0 (2026-12-24)

First version of the core on npm.

### Added

- Instagram and Messenger: `buildQuickReplies`, `buildButtons`, `buildCards`, `buildPrivateReply`
  and `sendPrivateReply`.
- `SECURITY.md`, this changelog and issue forms.

### Fixed

- The README of the core told people to install a package that was not on npm yet.

## 0.1.0 (2026-12-23)

First public version, on GitHub only: the `core` library, the `server` and `web` examples and
the guide in Portuguese.
