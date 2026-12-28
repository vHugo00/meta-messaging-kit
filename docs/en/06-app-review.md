[Português](../06-app-review.md) · English

# 06. App Review

App Review is the analysis in which a person at Meta watches your video, reads your notes and decides whether each permission moves to advanced access. It is the step where we lost the most time. This chapter is what we wish we had read before the first submission.

## What happened to us

| When | What we submitted | Result |
|---|---|---|
| July 2026 | Five permissions: the three `pages_*` for Messenger and two for ads | **All five rejected**, all for the same reason: Policy 1.6, the video did not demonstrate the complete experience |
| August 2026 | Re-recorded videos and rewritten texts | Package redone from scratch (the script is below) |
| August to September 2026 | The two WhatsApp permissions, as a Tech Provider | Approved in a little over 3 weeks |
| November to December 2026 | `business_management` and `pages_read_engagement` | Approved in about 18 days |

One important detail of the July rejection: Meta said in writing that the **use case was allowed**. The problem was only the video. Read the rejection text calmly before you touch the product.

## The three real reasons for rejection

### 1. The "Reconnect" screen

In the rejected video, at 22 seconds, Meta's screen asked whether we wanted to **reconnect** the account to the app, with a `Reconnect` button (`Reconectar` in Portuguese). This happens when the account doing the recording has already authorized the app before: Meta shows a shortened flow, without the list of permissions.

The reviewer needs to see the person **granting** the permission. In the shortened flow they do not see it. That was literally the text of the rejection.

**How to solve it:** before recording, revoke the app on the Facebook account that will appear in the video (the path is in the preflight, below) and record in an incognito window.

### 2. The notes promised what the product did not do

The text we wrote said that the system showed the list of Pages and that the person selected one. The product actually took the first Page on the list and connected it by itself. There was even a comment in the code promising the selector for the future.

A mismatch between what the video shows and what the notes claim is a reason for rejection on its own.

**How to solve it:** we built the Page selection dialog. The server keeps the list for 15 minutes and the connection is only created when the person clicks. That click is the demonstration of `pages_show_list`. We kept the click mandatory even when the person has only one Page.

**What this kit does.** The examples have this dialog: `server` keeps the list for 15 minutes and `web` shows it, with the click mandatory also when there is only one Page ([chapter 11](11-instagram.md), step 7). What the `web` example does not have is an inbox or a templates screen. On its own, it is not enough to record the scenes for `pages_messaging`, `instagram_manage_messages` and the two WhatsApp permissions.

### 3. The video showed what it should not

Right at the start of the recording, the browser's autofill opened the list of saved accounts. It was not mentioned in the rejection, but it is the kind of thing that cannot go to a reviewer.

**How to solve it:** an incognito window solves this one and the previous one at once.

## What the reviewer wants to see

For each permission, three things, in order, without cuts:

1. **The Meta login happening on screen.** Email, masked password and, if there is one, the two-factor authentication completed right there.
2. **The complete consent screen**, with the permissions written out in full.
3. **The permission in use inside your product.** The login is not enough: the reviewer wants to see the effect.

What counts as "in use":

| Permission | The scene that proves it |
|---|---|
| `pages_show_list` | Your dialog listing the person's Pages, in frame for a few seconds, before the click |
| `pages_manage_metadata` | The moment right after the Page is chosen, when the server subscribes to the webhooks. Since it does not appear on screen, say so in the notes |
| `pages_messaging` | A message arriving in the inbox and the reply arriving in Messenger, with both screens visible |
| `instagram_basic` | The username of the Instagram account appearing as connected |
| `instagram_manage_messages` | A direct message arriving and the reply arriving on Instagram |
| `whatsapp_business_management` | The connection of the number and the templates screen |
| `whatsapp_business_messaging` | Message received and reply delivered on WhatsApp |
| `business_management` | A Page from a business portfolio appearing in your selection list |

## Recording rules

We learned these from the rejection and from recording again.

- **Continuous video.** No cuts between login, consent and use.
- **Address bar visible** the whole time.
- **Up to 5 minutes** per video. Ours were between 2 and 3 minutes.
- **1080p.** If you record two windows side by side, normalize the export to 1920 x 1080.
- **English captions burned into the video** when the interface is not in English. Ours is in Portuguese and stayed in Portuguese. The caption explains each screen and each button ("the user clicks Conectar, which opens Meta's login dialog").
- **The caption must not cover anything.** We used a black strip at the bottom, so that the caption would not hide the address bar or the typing field.
- **A single tab**, in an incognito window.
- **The same video can be attached to more than one permission**, when it shows all of them.

This guide has no record of the tool used to record and caption.

## Preflight: do it in order, before recording

1. **Revoke the app on the Facebook account that will record.** On Facebook: `Settings & privacy` › `Settings` › `Business integrations` › remove your app. Without this, the "Reconnect" screen appears.
2. **Know the side effect.** Revoking the app kills the tokens of every connection made by that account. Calls start answering code 190 with subcode 460. Do not use the account that holds up production connections.
3. **Delete the old connection in your system's demo account.** If your product already shows that Page as connected, the video starts at the end.
4. **Check the Facebook account that will record:**
   - it has a role on the app (administrator, developer or tester), because the app does not have advanced access yet;
   - it is an administrator of a real Page;
   - the Page is **not** in a business portfolio of which that account is not a member. We lost three attempts in a single day this way (the list of Pages came back empty) and recorded with another Page.
5. **Prepare the other end.** A phone with another account, to send the test message and show the reply arriving.
6. **Prepare the screen.** Incognito window, one tab, the right resolution, system notifications turned off.
7. **Rehearse once without recording.** And watch the whole video again before submitting: that is how we found the defect described further down.

## Scene by scene script (Messenger)

This is the video we re-recorded in August 2026, 2 minutes and 38 seconds long, two windows side by side: on the left the Messenger of the person writing, on the right our system.

| Time | What appears |
|---|---|
| 00:00 | Login to the system, in an incognito window, with the demo account |
| 00:10 | Connections screen, with the channel cards still empty |
| 00:20 | Click to connect Messenger. The browser goes to `facebook.com`, with the login URL visible |
| 00:30 | Facebook login on screen: email and masked password. It is not "Reconnect" |
| 00:40 | Facebook two-factor authentication, completed on screen |
| 01:00 | "Continue as..." |
| 01:10 | Meta's asset selector: Pages, with one checked |
| 01:20 | Instagram account selector |
| 01:28 | **The consent screen with the three permissions written out**: show the list of Pages, manage the Page's conversations on Messenger, manage the Page's accounts, settings and webhooks. This was the scene missing from the rejected video |
| 01:40 | Back to the system |
| 01:47 | The "Select Page" dialog, with the name, the category and the ID of the Page |
| 01:52 | Page connected notice. The card now shows one connection |
| 02:10 | The inbox receiving the "Hi" sent through Messenger |
| 02:30 | Both screens: the reply leaves the system and arrives in Messenger |

### The defect the video itself revealed

When we watched the recording again, we saw that at 1:40 the return from the login landed on the wrong tab of the system (the profile one). The Page selection dialog only appeared because the person recording clicked on the connections tab. A reviewer who did not click would be stuck, and would conclude that the connection had failed.

We fixed it so that the return from the login always lands on the screen that shows the result. **Watch your video again as if you were the reviewer**, without knowing where to click.

Another judgment call: Meta's screen shows the name of every Page the account manages. If your account manages customers' Pages, they appear. Record with an account that has few assets.

## Script for Instagram and WhatsApp

The scripts below are the ones we planned. This guide has no confirmation that these, scene by scene, were the approved videos.

**Instagram** (same skeleton as Messenger):

1. Log in to the system with the demo account.
2. Connections screen › connect Instagram.
3. Facebook login on screen and complete consent, checking the Page that has the Instagram account linked to it.
4. Back in the system, the selection dialog shows the account with its username. Select it.
5. From another Instagram account, send a direct message. It appears in the inbox.
6. Reply from the system. The reply appears on Instagram.

**WhatsApp:**

1. Log in to the system with the demo account.
2. Connections screen › connect official WhatsApp.
3. The number connection flow until it appears as connected.
4. From a phone, send a message to the number. It appears in the inbox.
5. Reply from the system. The reply arrives on the phone.
6. Open the templates screen, create a template and show the status as in review and then approved.

If some part runs server to server, with no login screen (for example, a system user token), **declare it in the notes**. Otherwise the reviewer looks for a login that does not exist.

## How to fill it in on the dashboard

The path we used: App Dashboard › `Use cases` › `Customize` on the use case › `Permissions and features` tab › `Actions` › `+ Add to App Review` (`+ Adicionar à análise do app`).

For each permission added, the dashboard asks for:

| Field | What to write |
|---|---|
| How the app will use the permission (`How will your app use this permission?`) | One paragraph: what the product is, which Graph call uses the permission and what you do **not** do with it |
| Step by step instructions | Numbered steps, in the same order as the video, with the button name as it appears on screen and the translation in parentheses |
| Screen recording | The video |
| Test credentials | Login and password of the demo account |

After you fill in all of them, the submission sits in the `App Review` area.

## Sample texts, in English

The texts below follow the ones we wrote for the August 2026 package. Replace `YOUR_PRODUCT` and the screen names with yours, and adjust each step to what **your** video shows.

### `pages_show_list`

How the app uses it:

```text
YOUR_PRODUCT is a customer service inbox for small businesses in Brazil. We use
pages_show_list only to list the Facebook Pages the logged-in user manages
(GET /me/accounts), so they can choose which Page to connect to the shared inbox.
The list is shown once, on the connection screen. We store only the id, the name
and the access token of the Page the user selects. The product UI is in Brazilian
Portuguese; the screencast has English captions for every step.
```

Step by step:

```text
1. Log in at https://app.example.com with the test credentials provided below.
2. Open "Configurações" (Settings) > "Conexões" (Connections) and, on the
   "Facebook Messenger" card, click "Conectar" (Connect).
3. Complete the Facebook login and grant access to at least one Facebook Page.
4. Back in YOUR_PRODUCT, the "Selecionar Página" (Select Page) dialog lists the
   Pages you manage. This is pages_show_list in use.
5. Select a Page and click "Conectar Página" (Connect Page).
6. From another account, send a Messenger message to that Page. It appears in the
   inbox ("Atendimentos"). Reply from YOUR_PRODUCT and the reply is delivered on
   Messenger.
```

### `pages_messaging`

```text
We send and receive Messenger messages on behalf of the connected Page
(POST /me/messages with the Page access token) so that human agents can answer
customers from the shared inbox. The screencast shows an incoming message
arriving in the inbox and the agent's reply being delivered on Messenger. We only
reply to conversations started by the customer.
```

### `pages_manage_metadata`

```text
Used once, at connection time, to subscribe the selected Page to messaging
webhooks (POST /{page-id}/subscribed_apps), so that incoming messages reach the
inbox. This is a server-side step that runs right after the user selects the Page
in the screencast. Without it no message is received. We do not change any other
Page setting.
```

### The others

The next ones are templates written for this guide. They are not the texts of a real submission of ours, so treat them as a starting point.

`instagram_basic`:

```text
We use instagram_basic to find the Instagram professional account linked to the
Facebook Page the user selects (the instagram_business_account field of
GET /me/accounts) and to show the username of the connected account on the
connection screen. We also read the name and username of the person who sent a
direct message, so the agent knows who they are talking to. We do not read media,
followers or insights.
```

`instagram_manage_messages`:

```text
We send and receive Instagram direct messages on behalf of the connected
professional account (POST /me/messages with the Page access token) so that human
agents can answer customers from the shared inbox. The screencast shows a direct
message arriving in the inbox and the reply being delivered on Instagram.
```

`whatsapp_business_management`:

```text
YOUR_PRODUCT is a Tech Provider. Our customers connect their own WhatsApp Business
Account through Embedded Signup. We use whatsapp_business_management to list the
phone numbers of the customer's account, subscribe our app to its webhooks
(POST /{waba-id}/subscribed_apps), register the phone number and manage message
templates (list, create, delete) on the customer's behalf. The screencast shows
the connection flow and the template screen.
```

`whatsapp_business_messaging`:

```text
We send and receive WhatsApp messages on behalf of our customers
(POST /{phone-number-id}/messages) so that their agents can answer from the shared
inbox. Free-form messages are only sent inside the 24-hour customer service
window; outside it, only approved templates are sent. The screencast shows an
incoming message and the reply being delivered on WhatsApp.
```

`business_management`:

```text
Most of our customers keep their Facebook Page inside a business portfolio. For
those Pages, GET /me/accounts returns an empty list unless the app has
business_management. We use it only to read the Pages owned by, or shared with,
the user's business portfolios (GET /me/businesses, owned_pages, client_pages),
so the Page appears in the selection dialog. We do not create, edit or remove any
business asset.
```

`pages_read_engagement`:

```text
Used only to read the basic fields of the Page the user granted
(GET /{page-id}?fields=id,name,access_token), which is required to obtain the Page
access token when the Page belongs to a business portfolio. We do not read posts,
comments or reactions.
```

### When the permission comes with a padlock

If you are forced to submit a permission that the use case includes and the product does not fully use, add this to the text:

```text
This permission is requested because it is bundled with this use case and cannot
be removed. Our product experience is strictly read-only, as shown in the
screencast: nothing in the UI creates or edits these assets.
```

## The reviewer's test account

The reviewer enters your system with the credentials you provide. Four precautions, all learned in practice:

1. **It must have the administrator role in your system.** In ours, the connection screens are for administrators only. With a lower role the reviewer would not even see the menu.
2. **Fictitious data only.** Create a demo company with made-up conversations and contacts.
3. **No two-factor authentication that depends on an email inbox.** The reviewer does not read the code that arrives by email. Exempt only that account, with a date on which the exemption expires by itself.
4. **Clean up afterwards.** Once the review is approved, disconnect the Page left in the demo account and check that the exemption has expired.

## Checklist before submitting

- [ ] The video is attached to **each** permission in the submission.
- [ ] The written step by step mirrors the video, one to one.
- [ ] The video shows the Facebook login and the complete consent screen, not "Reconnect".
- [ ] The video shows each permission in use in the product.
- [ ] Captions in English, without covering the address bar.
- [ ] Test credentials filled in and tested in an incognito window.
- [ ] No extra permission added to the review.
- [ ] Only the webhook fields the code handles are subscribed.
- [ ] Data handling declaration matches the real list of vendors.
- [ ] The app is still unpublished. Publish after the approvals. Exception: if the video shows a Page comment, it only arrives once the app is published ([chapter 02](02-create-the-app.md)).

## Timelines

- In the smaller rounds, the answer came in 5 to 7 days.
- The WhatsApp one as a Tech Provider took a little over 3 weeks.
- The November one took about 18 days.

There is no guaranteed timeline. A rejection costs the whole round plus the time to record again. One more week preparing is better than two waiting again.

## After approval

1. **Confirm through the Graph**, not by the email: `GET /YOUR_APP_ID/permissions` (chapter 03).
2. **Adjust the login Configuration** to request the new permissions.
3. **Test with someone who has no role on the app.** An app administrator testing proves nothing. After the December approval, our test with the administrator account passed, and we still had to see the connection of a real customer.
4. **Update the product's error texts.** We had a message saying that Meta had not granted an access yet. After the approval it was no longer true.
5. **Publish the app** when all the necessary permissions are approved.

## Next step

Receiving events without losing any: [chapter 07](07-webhooks.md).
