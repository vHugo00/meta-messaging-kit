[Português](../05-permissoes.md) · English

# 05. Permissions

The golden rule: request only what the product uses, and be able to say which Graph call uses each permission. The App Review reviewer looks for exactly that link in the video.

## Where the token's permissions come from

With Facebook Login for Business, the list of permissions lives in the Configuration in the dashboard (`config_id`), not in the code.

- With `config_id` in the login URL, the `scope` parameter is ignored.
- Selecting a permission in the Configuration does not release it for customers. It needs to have advanced access (chapter 03).
- Requesting in the Configuration a permission the app has not been granted creates a consent screen that promises what the token does not deliver. Keep the Configuration identical to the approved list.
- What the token really received only appears in `debug_token`, in the `scopes` and `granular_scopes` fields (chapter 14).

## Main table

"Needs App Review" means: it needs advanced access to work with a customer who has no role in the app.

| Permission | Channel | What it is for | Graph calls that use it | Needs App Review |
|---|---|---|---|---|
| `whatsapp_business_messaging` | WhatsApp | Send and receive messages | `POST /{PHONE_NUMBER_ID}/messages`, `POST /{PHONE_NUMBER_ID}/media`, `GET /{media-id}`, `messages` webhook | Yes, for customers' numbers |
| `whatsapp_business_management` | WhatsApp | Manage the account: numbers, templates, webhook subscription | `GET /{WABA_ID}/phone_numbers`, `POST /{WABA_ID}/subscribed_apps`, `GET`, `POST` and `DELETE /{WABA_ID}/message_templates`, `POST /{PHONE_NUMBER_ID}/register`, `POST /{PHONE_NUMBER_ID}/request_code`, `POST /{PHONE_NUMBER_ID}/verify_code`, `GET /{PHONE_NUMBER_ID}?fields=...`, `GET /{WABA_ID}?fields=pricing_analytics...` | Yes, for customers' WABAs |
| `pages_show_list` | Messenger and Instagram | List the Pages the person manages, so they can choose | `GET /me/accounts` | Yes |
| `pages_manage_metadata` | Messenger and Instagram | Subscribe the Page to webhook events | `POST /{PAGE_ID}/subscribed_apps`, `DELETE /{PAGE_ID}/subscribed_apps` | Yes |
| `pages_messaging` | Messenger and Instagram | Send and receive messages through the Page | `POST /me/messages` with the Page token, message webhooks, `GET /{PSID}?fields=first_name,last_name` | Yes |
| `instagram_basic` | Instagram | Find the Instagram account linked to the Page and read the profile of whoever wrote | `GET /me/accounts?fields=...,instagram_business_account{...}`, `GET /{IGSID}?fields=name,username,profile_pic` | Yes |
| `instagram_manage_messages` | Instagram | Send and receive Direct messages | `POST /me/messages` with the Page token, webhooks for the `instagram` object | Yes |
| `business_management` | Messenger and Instagram | See Pages that belong to a business portfolio | `GET /me/businesses`, `GET /{portfolio-id}/owned_pages`, `GET /{portfolio-id}/client_pages`. It also makes `GET /me/accounts` list those Pages | Yes |
| `pages_read_engagement` | Messenger and Instagram | Read a Page node directly, by ID | `GET /{PAGE_ID}?fields=id,name,access_token` | Yes |

`public_profile` and `email` appear in the app's list without you doing anything. Do not add them to the review on your own.

> **From the documentation.** If your app uses the new Instagram product, the names change to `instagram_business_basic` and `instagram_business_manage_messages`. Both families appear in the dashboard. Use the one that matches the path you chose in chapter 01 and do not mix them.

## The story of `business_management` and `pages_read_engagement`

This is the most expensive lesson in the chapter.

In May 2026 we did an audit: we listed each permission requested and looked for the call that used it. `business_management` and `pages_read_engagement` had no call at all. We removed both from the Configuration, to arrive at App Review with the minimum.

Months later, real customers were trying to connect Messenger and getting "no Page found". Between October and November 2026 there were 15 attempts from two customers, all with the same result. What was happening:

1. The token had `pages_show_list`, and `debug_token` showed the right Page in the permission's targets.
2. `GET /me/accounts` returned `{"data":[]}` with HTTP 200. No error.
3. `GET /{PAGE_ID}` directly answered with error `(#100)` asking for `pages_read_engagement`.
4. `GET /me/businesses` answered `(#100) Missing Permission`.

The cause: the Page belonged to a **business portfolio**. A Page in a portfolio only appears in `/me/accounts` when the app has `business_management` with advanced access, and reading the node directly requires `pages_read_engagement`. Almost every business that advertises has its Page inside a portfolio. In other words, it was the common case, not the exception.

We selected both in the Configuration and submitted them to App Review in mid-November. They were approved in early December 2026.

What to take from this:

- The "no call, no permission" audit is right as a method, but the missing call was one we had not written yet.
- Test the connection with a Page in a portfolio, and with an account that is not an app administrator, before considering the flow ready.
- `{"data":[]}` with HTTP 200 does not mean "the person has no Page". Chapter 11 shows how to tell the cases apart.

**To test with a Page outside any portfolio.** With `business_management` in the request, the login screen makes the person choose at least one business. Without it, the question goes away and the Page connects normally (December 2026). In the example server, `PAGE_PORTFOLIOS=false` leaves the permission out of the login. Keep it on for customers, for the reason above. With `META_PAGES_LOGIN_CONFIG_ID` the variable has no effect: the Configuration decides, so remove the permission there.

## What not to request

Do not add to the review anything the product does not use. Each extra permission asks for a video and a justification, and increases the chance of rejection.

| Do not request | Why |
|---|---|
| `pages_manage_posts` | Only for publishing to the Page feed |
| `pages_manage_engagement` | Only for replying to comments and reactions on posts |
| `pages_read_user_content` | Only for reading user content on posts |
| `paid_marketing_messages`, `marketing_messages_messenger` | Only for sending paid marketing on Messenger, which this kind of customer service does not send |
| `pages_utility_messaging` | Only for sending utility templates on Messenger |
| `instagram_content_publish` | Only for publishing to the feed or stories |
| `instagram_manage_comments` | Only for moderating comments or replying to a comment privately ([chapter 12](12-messenger.md)). In the kit, it is only requested with `PAGE_COMMENTS=true` |
| `instagram_manage_insights` | Only for profile metrics |
| `leads_retrieval`, `catalog_management` | Other products |
| `ads_management` | Only for creating or editing ads. If your product only reads metrics, the read permission is enough |

## Permissions with a padlock

When you choose a use case, the dashboard brings in permissions marked as required for that case. They come with a padlock and cannot be removed. We saw this with an ads permission and with `business_management` in the Messenger use case.

What to do:

- Do not try to remove them. It is enough not to click `Add to App Review` (`Adicionar à análise do app`) on the ones you will not use.
- If you are forced to submit one of them along with the rest, write in the justification, in plain words, that it comes in the use case package and that the product does not use it beyond what the video shows.

In one of our submissions, the list of things to leave out of the review included `pages_read_engagement`, `business_management`, `whatsapp_business_management`, the new Instagram variant and a feature called "Business Asset User Profile Access". Later we needed three of them. The right list is the one for your product at that moment.

## Webhook fields count too

The reviewer looks at the subscribed webhook fields. A subscribed field that the code does not handle is seen as collecting more than necessary.

In May 2026 we found two subscribed fields in the Instagram dashboard that we did not use: `comments` and `live_comments`. We turned them off before submitting. Do the same check with the table in chapter 07.

## Data handling declaration

App Review includes questions about data handling and about third parties that receive the data (processors). Keep the list identical to your real vendors. A vendor that left the product needs to leave the declaration, and it is easy to forget.

## How to check what reached the token

```bash
curl -s "https://graph.facebook.com/vXX.0/debug_token?input_token=TOKEN_TO_CHECK" \
  -H "Authorization: Bearer YOUR_APP_ID|YOUR_APP_SECRET"
```

Look at three fields:

| Field | What it tells you |
|---|---|
| `scopes` | The permissions granted |
| `granular_scopes[].target_ids` | On which Pages, accounts or WABAs each permission is valid |
| `app_id` | Whether the token really belongs to your app |

**What this kit does.** The inspection is the `debugToken` function, in [`packages/core/src/oauth.ts`](../../packages/core/src/oauth.ts). The app token goes in the `Authorization` header, as in the example above. In the same file, `missingScopes` says which permissions are missing, `scopeTargets` returns the `target_ids` of a permission and `belongsToApp` checks the `app_id`. The `server` package uses `belongsToApp` and `missingScopes` in the Page login, before accepting the token: if a permission the channel cannot work without is missing, the login comes back with `missing_permissions` instead of creating a half-made connection. The minimum list for each channel is the `REQUIRED_SCOPES` constant, in [`packages/server/src/connections/pages.ts`](../../packages/server/src/connections/pages.ts).

## Next step

How to submit all of this for review: [chapter 06](06-app-review.md).
