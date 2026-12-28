[Português](../02-criar-o-app.md) · English

# 02. Create the app and the products

A single app serves all three channels. The dashboard is at `https://developers.facebook.com/apps`.

For the whole path of each channel, with the traps of a real test, read the walkthroughs on my blog (in Portuguese): [WhatsApp](https://vhugo.com.br/blog/criar-app-meta-whatsapp/), [Instagram](https://vhugo.com.br/blog/criar-app-meta-instagram/) and [Messenger](https://vhugo.com.br/blog/criar-app-meta-messenger/).

## Before you create it

Have these at hand:

- A business portfolio (`https://business.facebook.com`) for your company. The app needs to belong to it for business verification to count.
- A domain with valid HTTPS. Webhooks and login require a valid certificate.
- The public pages for the privacy policy, terms of use and data deletion instructions (chapter 16). The dashboard asks for the URLs and App Review checks them.
- An app icon of 1024 x 1024 pixels.

## Create the app

> **From the documentation.** The app creation wizard changes its look often (app types, use cases). This guide does not describe the wizard's screens because we have no record of them. Follow the wizard, choosing what involves business messaging, and link the app to your company's portfolio.

The app we use ended up with four products added:

| Product in the dashboard | What it is for |
|---|---|
| WhatsApp Business Platform | Cloud API and WhatsApp webhooks |
| Messenger | Page messages and webhooks for the `page` object |
| Instagram (Messaging API) | Webhooks for the `instagram` object |
| Facebook Login for Business | The authorization screen and the Configurations that define the permissions |

## Basic settings

Path: App Dashboard › `App settings` › `Basic`.

| Field | What to enter |
|---|---|
| App ID | Public. Goes in the front end and in the login URLs |
| App secret (`Show` button) | Server only. Keep it in an environment variable |
| App domains | `example.com` and the subdomains that serve the system and the API |
| Privacy Policy URL | Public page |
| Terms of Service URL | Public page |
| Data deletion instructions | Public page or callback URL (chapter 16) |
| App icon | 1024 x 1024, PNG |
| Category | In our case, the one for business and Pages |

The dashboard also asks for the **Data Use Checkup**, which appears as a pending action. Answer it before App Review.

## Facebook Login for Business

This product is the heart of the Instagram and Messenger connection, and also of WhatsApp's Embedded Signup.

### Configurations

Path: `Facebook Login for Business` › `Configurations`.

A Configuration is a package of permissions and asset types, with an identifier: the `config_id`. The authorization screen asks for exactly what the Configuration says.

**The rule that confuses people most:** when the login carries a `config_id`, the `scope` parameter in your code is ignored. The permissions come from the Configuration in the dashboard. Changing the code does not change what the token receives. The only way to know what reached the token is to ask `debug_token` (chapter 14).

How we organized it:

| Configuration | Assets | Permissions |
|---|---|---|
| Messaging (Instagram and Messenger together) | Pages, with the linked Instagram | Those in the chapter 05 table for the two channels |
| WhatsApp Embedded Signup | WhatsApp accounts | `whatsapp_business_management`, `whatsapp_business_messaging` |

A single Configuration for Instagram and Messenger is enough, because Instagram goes through the Page.

> **From the documentation.** For Embedded Signup, Meta offers ready-made Configuration templates. One of them generates a token valid for 60 days (`WhatsApp Embedded Signup Configuration With 60 Expiration Token`). The business integration token does not expire by default, and expires in 60 days when the Configuration asks for it. Check which template you chose, because that decides whether you need renewal (chapter 14).

### Login settings

Path: `Facebook Login` › `Settings`.

| Field | What to enter | What happens if it is missing |
|---|---|---|
| Valid OAuth Redirect URIs | The exact URL of your callback, for example `https://api.example.com/oauth/pages/callback` (this is the path the `server` package uses), and the front end domain if you use the SDK | Meta refuses the login with a URL error |
| Allowed Domains for the JavaScript SDK | `https://app.example.com` | The Embedded Signup popup does not open |
| Login with the JavaScript SDK | On | The Embedded Signup popup does not open |

In our case the Embedded Signup popup would not open and the reason was these fields: the SDK domain list was empty, and only the API domain was in the URIs, not the front end one.

> **From the documentation.** For Embedded Signup, Meta asks for these to be on, in the client OAuth settings: `Client OAuth login`, `Web OAuth login`, `Enforce HTTPS`, `Embedded Browser OAuth Login`, `Use Strict Mode for redirect URIs` and `Login with the JavaScript SDK`. Only domains with HTTPS are accepted ([implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)).

## Webhooks for each product

Each product has its own webhook screen, with a callback URL and a verify token. The details are in chapter 07. The summary:

| Product | Where to configure it | Webhook object |
|---|---|---|
| WhatsApp | `WhatsApp` › `Configuration` | `whatsapp_business_account` |
| Messenger | `Messenger` › `Webhooks`, in the Page section | `page` |
| Instagram | `Instagram` › `Webhooks` | `instagram` |

Use a different verify token per product. Generate each one with a random byte generator (32 bytes in hexadecimal will do).

## Variables that come out of the dashboard

| Variable | Where it comes from | Where it lives |
|---|---|---|
| `YOUR_APP_ID` | `App settings` › `Basic` | Server and front end |
| `YOUR_APP_SECRET` | `App settings` › `Basic` | Server only |
| `CONFIGURATION_ID` for messaging | `Facebook Login for Business` › `Configurations` | Server |
| `CONFIGURATION_ID` for Embedded Signup | Same | Front end (it is public) |
| Verify tokens, one per product | You generate them | Server and dashboard |
| Graph version | You choose it | `GRAPH_API_VERSION` constant |

**What this kit does.** The `server` package reads the environment with validation and refuses to start if any required variable is missing or malformed. The function is `loadEnv`, in [`packages/server/src/env.ts`](../../packages/server/src/env.ts), and the error message lists the names of the variables, never the values. The commented template is [`packages/server/.env.example`](../../packages/server/.env.example).

| Placeholder in this guide | Variable in `server` | Variable in `web` |
|---|---|---|
| `YOUR_APP_ID` | `META_APP_ID` | `VITE_META_APP_ID` |
| `YOUR_APP_SECRET` | `META_APP_SECRET` | Does not exist in the browser |
| `CONFIGURATION_ID` for messaging | `META_PAGES_LOGIN_CONFIG_ID` (optional: without it the login requests the scopes directly) | |
| `CONFIGURATION_ID` for Embedded Signup | | `VITE_WHATSAPP_CONFIG_ID` |
| Verify tokens | `WHATSAPP_VERIFY_TOKEN`, `INSTAGRAM_VERIFY_TOKEN`, `MESSENGER_VERIFY_TOKEN` | |
| Graph version | `META_GRAPH_VERSION` (optional: the default is the `GRAPH_API_VERSION` constant, in [`packages/core/src/constants.ts`](../../packages/core/src/constants.ts)) | `VITE_GRAPH_VERSION` |

The server also asks for secrets that do not come out of the dashboard: `API_KEY`, `OAUTH_STATE_SECRET` (which cannot be the same as the app secret) and `TOKEN_ENCRYPTION_KEY`.

## Development mode and live mode

While the app is not published, only people with a role in the app (administrator, developer, tester) can authorize it and receive webhooks. This has four effects:

1. You can develop and record the App Review video without any approval, using accounts that have a role in the app. The roles are in `App roles`.
2. **Working with your account proves nothing about the customer.** An app administrator receives permissions that a customer without a role only receives with advanced access. We saw this twice (chapters 03 and 11).
3. Some reads fail for people who are not testers. For example, fetching the name of whoever wrote on Messenger failed for lack of permission when the person had no role in the app.
4. **Page comments do not arrive, not even the administrator's.** We saw it in December 2026, with a test Page: messages arrived and the `feed` field did not, with no error at all. The subscription looked right and the dashboard's `Test` button worked. After publishing the app, the next comment arrived in seconds. The earlier ones never came.

Publishing the app (switching to live mode) was the last step, after the approvals. An app that is only for testing can be published earlier: with Messenger and Instagram and no portfolio, the dashboard only required the privacy policy URL, and the same screen takes the app down. Publishing does not replace advanced access. WhatsApp comes with a test number in the dashboard, which is good for checking the API call and the webhook. In a December 2026 test with that number, which is a US one, a send to a Brazilian phone was accepted by the API and failed in the webhook with `130497` ([chapter 15](15-errors.md)), a reply inside the 24 hour window included. Receiving worked.

## Next step

Business verification and access levels: [chapter 03](03-verification-and-advanced-access.md).
