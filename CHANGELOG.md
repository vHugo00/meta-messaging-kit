# Changelog

Follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). While the version is 0.x, a
minor version may change the public API.

## Unreleased

### Added

- Core: `readHistory` turns the `threads` of a `history` event into conversations.
- Core: `completeEmbeddedSignup` answers `onboardedAt`, and `requestBusinessAppSync` answers the
  `requestId` of Meta.
- Server: numbers that stay in the WhatsApp Business app (coexistence). It requests and imports
  contacts and chat history. Needs the migration `002_coexistence.sql`.
- Web: asks whether the number stays on the phone, and shows how the import is going.

### Fixed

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
