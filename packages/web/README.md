# @meta-messaging-kit/web

A one page React example that connects the three channels through the
[server example](../server/README.md), and shows what a person needs to see after that: which
account stopped, why, and what to do about it.

- **Connect WhatsApp**: opens WhatsApp Embedded Signup with `FB.login` (`config_id`,
  `response_type: 'code'`, `override_default_response_type: true`), waits for its two answers,
  the code and the ids of what the person chose, and posts them to the server.
- **Connect Instagram / Messenger**: asks the server for a login address (the server signs the
  OAuth state) and sends the browser to Facebook. On the way back the person chooses which of
  the granted Pages to connect. Nothing is connected before that.
- **The accounts**: one line runs down the page and every account hangs from it. The line is
  whole while the account works, cut when Meta refuses its messages, dotted when it needs a new
  login, and gone when the connection ended. The same is written next to it, with the reason
  and the button that solves it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/connections-dark.png">
  <img src="images/connections-light.png" width="520" alt="The web example with four accounts. A WhatsApp number and a Messenger Page are connected, a second WhatsApp number has its templates on hold because of the payment, and an Instagram account needs a new login.">
</picture>

No token ever reaches this page. The code exchange and everything after it happen on the
server.

The step by step guides are in [English](../../docs/en/README.md) and
[Portuguese](../../docs/README.md).

## Run it

Start the server example first, then:

```sh
cd packages/web
cp .env.example .env.local      # fill in the values
pnpm dev                        # http://localhost:5173
```

| Variable | Value |
|---|---|
| `VITE_API_URL` | Address of the server example |
| `VITE_API_KEY` | The `API_KEY` of the server. Example only, see below |
| `VITE_META_APP_ID` | Your Meta app id |
| `VITE_WHATSAPP_CONFIG_ID` | The Embedded Signup configuration id (Facebook Login for Business) |
| `VITE_GRAPH_VERSION` | Optional, defaults to `v25.0` |
| `TUNNEL_HOST` | Only for `pnpm dev` behind an HTTPS tunnel: the host of the tunnel |

The server must have `WEB_ORIGIN` set to the address of this page: it is the only origin its
CORS allows and where the Page login comes back to.

Things Meta requires before the buttons work:

- **HTTPS.** Meta only supports the login on domains with HTTPS. In development, put an HTTPS
  tunnel in front of port 5173, with its host in `TUNNEL_HOST` here and its address in
  `WEB_ORIGIN` on the server, and set `VITE_API_URL` to the `PUBLIC_URL` of the server. Read
  [About the API key](#about-the-api-key) first: the tunnel publishes it.
- **The domain, in two fields** of Facebook Login for Business > Settings: Allowed Domains for
  the JavaScript SDK and Valid OAuth Redirect URIs. Login with the JavaScript SDK has to be on.
- **A role in the app** for whoever tests, while the app is in development mode.

## About the API key

`VITE_API_KEY` ends up in the JavaScript bundle, where anyone can read it. That is acceptable
for a local example and nowhere else. In a real product this page talks to your own backend
with the session of the logged in user, and the backend talks to the messaging server.

With a tunnel in front of this page the example is not local anymore. Whoever opens the address
gets the key, and with the key can send messages from every account you connected. So:

- Use an `API_KEY` made only for the test, and change it when you are done.
- Put a password on the tunnel of this page, if the tool has that. The tunnel of the server has
  to stay open, because Meta calls it.
- Close the tunnel as soon as you finish.

## What is easy to get wrong in Embedded Signup

- **The script loads with the page, not with the click.** Browsers only allow a popup that
  opens straight from a click, and a click that waits for a download does not count. Until
  `fbAsyncInit` runs, `window.FB` is a stub that queues the calls, so the button waits for it
  (`src/lib/fbSdk.ts`).
- **A blocked popup says nothing.** The SDK never calls the `FB.login` callback back in that
  case, so the page tells the person what to look for and lets them cancel
  (`src/lib/signup.ts`).
- **The script can fail quietly.** `sdk.js` loads a second file. When a blocker stops only that
  one, no error event comes. After 8 seconds the page says so.
- **The code and the ids come apart**, in either order: the code in the `FB.login` callback,
  the ids in a `message` event on `window`. The code is valid for 5 minutes and only once.
- **Closing the window on the last step is not a cancellation for Meta.** It sends the ids, but
  the code only comes when the person clicks Finish. Without the code there is no token, so the
  page asks to open the setup again.

`src/lib/embeddedSignup.ts` reads the `message` events:

- It only accepts messages whose origin is `https://facebook.com` or a subdomain. Any page or
  browser extension can post to the window, so the origin is checked before the data is read.
- `FINISH` carries `waba_id` and `phone_number_id`. `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`
  carries only `waba_id`.
- `CANCEL` carries `current_step`, and `ERROR` carries `error_code` and `error_message`. Older
  versions reported a failure as a `CANCEL` with an error inside, so that is read too.

Before opening the window the page asks where the number will be used. "On the phone and here"
is coexistence: another `extras` in `FB.login`, no registration, and past chats imported by the
server ([chapter 08](../../docs/en/08-whatsapp-connection.md)). It was not tried with a real phone yet.

The ids are only hints. The server confirms them with Meta using the exchanged token before
storing anything.

## Intentionally left out

- Disconnecting an account. The server has the route (`DELETE /connections/:id`); a button
  here needs a confirmation step, and knowing who may press it.
- Conversations. This page connects accounts, it does not read or send messages.
- Translations. Every sentence is in `src/lib/messages.ts` and `src/lib/accounts.ts`.

## Scripts

```sh
pnpm --filter @meta-messaging-kit/web dev
pnpm --filter @meta-messaging-kit/web test
pnpm --filter @meta-messaging-kit/web typecheck
pnpm --filter @meta-messaging-kit/web build
```
