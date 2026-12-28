[Português](../14-tokens.md) · English

# 14. Tokens

Tokens are what most often breaks an integration in silence. A token expires, gets revoked, and your system keeps showing "Connected".

## The types you will find

| Token | Where it comes from | Validity | Used for |
|---|---|---|---|
| User, short-lived | Code exchange at login | About 1 to 2 hours | Only to exchange for the long-lived one |
| User, long-lived | Exchange of the short-lived one | About 60 days | Listing Pages and generating Page tokens |
| Page | `GET /me/accounts`, with the long-lived token | In practice it does not expire, as long as the person keeps their access | Messenger and Instagram |
| Business, from Embedded Signup | Exchange of the signup code | No expiry by default, or 60 days if the Configuration asks for it | The customer's WhatsApp |
| System user | Created in the business portfolio | No expiry, or 60 days (what the dashboard recommends) | Your own assets |
| App | `YOUR_APP_ID\|YOUR_APP_SECRET` | Does not expire | `debug_token`, app subscriptions |

The validities are the ones we observed. Meta guarantees none of them.

## Exchange the short-lived one for the long-lived one

```
GET /vXX.0/oauth/access_token?grant_type=fb_exchange_token&client_id=YOUR_APP_ID&client_secret=YOUR_APP_SECRET&fb_exchange_token=SHORT_LIVED_TOKEN
```

Do it right after the login. Request the Page tokens **with the long-lived token**: a Page token generated from the short-lived one inherits the short validity.

## Find out the validity

Do not guess. Ask.

```
GET /vXX.0/debug_token?input_token=TOKEN_TO_CHECK
Authorization: Bearer YOUR_APP_ID|YOUR_APP_SECRET
```

| Field | What it says |
|---|---|
| `is_valid` | Whether it is still valid |
| `expires_at` | When it expires, in **seconds**. `0` means it does not expire |
| `data_access_expires_at` | When access to the user's data expires |
| `scopes` | Permissions granted |
| `granular_scopes` | Permissions per asset, with `target_ids` |

Two easy mistakes:

- Treating `expires_at` as milliseconds. The date ends up in 1970.
- Treating `0` as "already expired". It is the opposite.

**What this kit does.** What calls and reads the response is `debugToken` (with `parseTokenInfo`), in [`packages/core/src/oauth.ts`](../../packages/core/src/oauth.ts): `expires_at` in seconds becomes a date, and `0` becomes "does not expire". The `tokens` module, in [`packages/core/src/tokens.ts`](../../packages/core/src/tokens.ts), does the math on top of that: `tokenStatus`, `shouldRefreshToken` (less than 10 days left) and `needsReconnect` (already expired, and an expired token can no longer be exchanged). The short-to-long exchange and the renewal are `exchangeLongLivedToken`, also in `oauth.ts`.

## Renew

For the Embedded Signup token with a 60 day validity, we renew when there are less than 10 days left:

```
GET /vXX.0/oauth/access_token?grant_type=fb_exchange_token&client_id=YOUR_APP_ID&client_secret=YOUR_APP_SECRET&set_token_expires_in_60_days=true&fb_exchange_token=CURRENT_TOKEN
```

Rules for the renewal routine:

1. Run it every day. A weekly routine with a 10 day margin loses tokens if it fails once.
2. **A temporary error does not deactivate the connection.** Network down, a 5xx response and rate limiting: try tomorrow. In the source system, a first version deactivated the connection on any error, and an outage at Meta took down healthy connections.
3. Only deactivate when Meta says the token is dead: the invalid token codes, `190` and `102`.
4. **The `190` from `debug_token` is about your app, not the customer.** That call is authenticated with `YOUR_APP_ID|YOUR_APP_SECRET`, and a refused credential answers the same `190` (we checked on December 23, 2026). The customer's token, when it is dead, does not bring the call down: `is_valid: false` comes back. The exchange does not have this trap: there, an app Meta does not know answers `101`. If you mix the two up, you mark every connection as dead on the day the app secret is changed only in the App Dashboard.
5. After renewing, query `debug_token` again and save the new date.
6. Warn the customer before the expiry if the renewal failed. Reconnecting takes a minute. Finding out because customer service stopped costs a day.

**What this kit does.** The routine is `refreshTokens`, in [`packages/server/src/connections/refresh.ts`](../../packages/server/src/connections/refresh.ts). It runs at startup and then every `TOKEN_REFRESH_INTERVAL_HOURS` (24 by default), and can be called by hand with `POST /admin/tokens/refresh`. It looks at the active or blocked connections in two cases: the ones that have an expiry date and the ones `debug_token` could not describe at connection time (empty `token_checked_at` column), to ask again. A Page token, which does not expire, is left out.

| What happens in the renewal | What the server does with the connection |
|---|---|
| The exchange answers `190` (invalid token) or `102` (dead session) | Marks `needs_reauth`. These are the **only** two codes that deactivate |
| `debug_token` answers `is_valid: false` | Same |
| The stored date has already passed | Marks `needs_reauth` without calling Meta |
| `debug_token` returns `190` as an error of the call | Keeps it active and saves `app_credentials_refused`: the app secret is wrong on the server (`AppCredentialsError`, in [`oauth.ts`](../../packages/core/src/oauth.ts)) |
| Any other Graph error, known or not | Keeps it active, saves only the error label in `last_refresh_error` and tries on the next run |
| Network failure, timeout, 5xx, rate limiting | Same: keeps it and tries again |
| `debug_token` fails after the exchange succeeded | Uses the validity that came in the exchange response |

What separates a dead token from a bad day at Meta is `classifyRefreshFailure`, in [`packages/core/src/tokens.ts`](../../packages/core/src/tokens.ts). While Meta is answering, someone may disconnect or connect again, and the routine cannot undo that: it only writes over the same token it read. Item 6, warning the customer, is not in the example. The state shows up in `GET /connections` and on the `web` package's screen, for whoever opens it.

## When the token dies early

| Sign | Cause |
|---|---|
| `190`, subcode `460` | The person changed their Facebook password |
| `190`, subcode `463` | Expired |
| `190`, subcode `458` | The person removed the app |
| `190`, no known subcode | Treat as invalid |
| `account_update` webhook with `PARTNER_REMOVED` or `PARTNER_APP_UNINSTALLED` | The customer removed you from the WhatsApp account |
| The Page disappears from `/me/accounts` | The person lost their role on the Page |

Subcodes `463` and `458` are from the documentation. `460` we saw ourselves.

One point that bites on Messenger and Instagram: the Page token depends **on the person** who connected. If they leave the company and lose access to the Page, the token dies with it. Advise the customer to connect with an admin who will stay around.

> **From the documentation.** On WhatsApp it is different: the Embedded Signup token belongs to the customer's portfolio, not to whoever clicked ([Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business)). One person leaving does not bring it down.

When you receive `190`:

1. Mark the connection as "needs to reconnect".
2. Stop that connection's send queue.
3. Warn the customer, with the reconnect button.
4. Do not delete the history.

In the kit, `190` or `102` on a send marks the message as failed and the connection as `needs_reauth` (`createOutboxWorker`, in [`packages/server/src/outbox/sender.ts`](../../packages/server/src/outbox/sender.ts)). On WhatsApp, code `0` does the same: the Cloud API documentation lists it as an authentication failure. From then on `POST /messages` answers 409 for that connection, and whatever was already in the queue fails without calling Meta. The history stays. The warning to the customer is not in the example.

## System user

A system user is a user that is not a person, created inside the business portfolio. Its token does not depend on anyone's password, and you choose its validity when you generate it: 60 days, which the dashboard recommends, or no expiry.

It is for **your own** assets: your test WABA, your Page, your internal routines.

What it does **not** do: reach the WABA of a customer connected through Embedded Signup. For that, only that connection's token works. We spent some time trying to use a single token for everything, and it does not work, nor should it.

Remember the error from [chapter 10](10-whatsapp-templates-and-pricing.md): if a call with a system user token answers that a permission is missing on the WABA, check whether the WABA is among the assets assigned to it.

The December 2026 dashboard has two kinds of asset for this, `WhatsApp accounts` and `Messaging accounts` (we saw it in Portuguese: `Contas do WhatsApp` and `Contas de mensagens`), and assigning one does not assign the other. In a test with the test number, with only the first the token could read the number, but listing templates and subscribing the app to the account answered `100`, and sending answered `10` (`Viewer cannot access the provided Paid Message Account`). Assign both.

## Store

A token gives access to people's conversations. Treat it like a password.

1. **Encrypted at rest.** The `server` package uses AES-256-GCM, with the key outside the database.
2. **Decryption has to fail loudly.** A function that returns its own input when it cannot decrypt sends the encrypted text as a `Bearer` to Meta, and the error that shows up is a misleading `190`. In the kit, a failed decryption throws an error and the call does not go out.
3. **In the header, never in the URL.** `Authorization: Bearer TOKEN`. A token in `?access_token=` shows up in server logs, proxy logs and network error messages.
4. **Never in the browser.** The code exchange happens on the server. The list of Pages goes to the screen without the tokens.
5. **Never in the log.** And that is harder than it looks. See below.

**What this kit does.** The vault is `createVault`, in [`packages/server/src/vault.ts`](../../packages/server/src/vault.ts). The key comes from `TOKEN_ENCRYPTION_KEY` (32 bytes in base64), with an identifier (`TOKEN_ENCRYPTION_KEY_ID`) written in front of each value, which lets you change the key and keep the old ones only for decryption (`TOKEN_ENCRYPTION_OLD_KEYS`). Each value is bound to the connection's row: an encrypted text copied to another row does not decrypt there. A missing key, an unknown key or an altered value throws `VaultError`, and nothing returns the input as output. `GET /connections` never selects the token columns (`listConnections`, in [`packages/server/src/connections/store.ts`](../../packages/server/src/connections/store.ts)).

### Where Graph forces you to put a secret in the URL

The header rule has two exceptions that are not up to you, because Graph only accepts these values as a query parameter:

| Call | What goes in the query | What goes in the header |
|---|---|---|
| `oauth/access_token` (code exchange, exchange for the long-lived one, renewal) | `client_secret`, `code`, `fb_exchange_token` | Nothing |
| `debug_token` | `input_token`, the token being checked | The app token (`YOUR_APP_ID\|YOUR_APP_SECRET`) |

In these calls the rule changes from "do not put it in the URL" to **"the URL is never logged"**. The reason is concrete: in some runtimes, the message of the error `fetch` throws on a network failure brings the whole URL, with the query. Whoever writes that message to the log writes the app secret.

In the kit, the Graph client ([`packages/core/src/graph.ts`](../../packages/core/src/graph.ts)) discards the original `fetch` error and throws a `GraphNetworkError` that only has the method and the path, without the query. No error from the client carries the URL. On the server side, the log records the request path without the query, and from an error only the name, code and reason come out ([`packages/server/src/logger.ts`](../../packages/server/src/logger.ts)).

### The token leaks where you do not expect it

- **Meta echoes secrets in the error message.** Some error responses repeat the parameter received, including the token or the code. Writing the raw `error.message` to the log writes the secret.
- **A network error brings the URL.** If the token is in the URL, the HTTP client's exception shows the whole URL.
- **The body of the token exchange** brings the token in the clear. Do not log `oauth/access_token` responses.

**What this kit does.** The cleanup is in the `graph` module, not in `errors`: `redactSecrets`, in [`packages/core/src/graph.ts`](../../packages/core/src/graph.ts), removes secrets by field name, by value and by format (parameters such as `access_token=` and `client_secret=`, and anything that looks like a Meta token). `toGraphApiError` passes Meta's texts through it before storing them. The `GraphApiError` message only has codes. Meta's text is in separate fields (`metaMessage`, `userMessage`, `details`), already clean.

**Never return the raw message of an error to the browser.** Not Meta's, and not that of any exception in your server: both can carry a token, a code, a phone number or the URL of a call. In the `server` package, the error response is always a stable code, sometimes with a sentence written by us, taken from the `core` catalog. The `metaFailure` function, in [`packages/server/src/routes/connections.ts`](../../packages/server/src/routes/connections.ts), returns the reason, that sentence and a label for support (for example `Meta 100/2388026`). The general handler, in [`packages/server/src/app.ts`](../../packages/server/src/app.ts), answers `bad_request` or `internal_error` and nothing else. In the Page login callback, the browser receives only a code in the URL.

## The app secret

The app secret signs webhooks and exchanges codes. If it leaks, someone can forge events for your system.

- Only on the server, in an environment variable or a vault.
- Never in a repository, not even in an example.
- Changing the secret in the App Dashboard invalidates the previous one. Plan for it: the webhook stops validating until the server receives the new one.

## Next step

Common errors: [chapter 15](15-errors.md).
