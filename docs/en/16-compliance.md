[Português](../16-conformidade.md) · English

# 16. Compliance

Notice: this chapter is not legal advice. It shows what Meta requires from the app and the points of the LGPD, Brazil's data protection law, that touch a messaging integration. Following what is here does not guarantee compliance with the law. Consult a professional for your case.

Another honest note: this is the part of the guide with the least first-hand experience. What is below about deauthorization and data deletion comes from Meta's documentation and is what the kit implements, not a production story.

That is why this chapter carefully separates three things: what Meta **requires**, what is **optional**, and what the kit's code actually does. Nothing here is deactivated or deleted "automatically" except what is written down, with the name of the route.

## What Meta asks for in the dashboard

In `App settings` › `Basic`:

| Field | What for |
|---|---|
| Privacy policy URL | Required for live mode and for App Review |
| Terms of service URL | Requested when you sign up as a Tech Provider |
| User data deletion | You must provide **one** of the two: a URL with instructions on how to request deletion, **or** a callback URL called by Meta |
| App icon, category and contact | They appear in the login window |

In the Facebook Login settings there is also the deauthorize callback URL. It is **optional**: the field can stay empty.

Summary of what is required:

| Item | At Meta | In the kit |
|---|---|---|
| Deauthorize callback | Optional | Implemented |
| Data deletion | Having one path is required. The automatic callback is optional, because the instructions URL replaces it | Automatic callback implemented |

The kit implements both callbacks because the automatic path is better for the person asking. You can publish without either of them, using only the instructions URL.

The reviewer opens the privacy policy. It has to be live, without a login, on the same domain as the product, and say what the app does with the data the permissions open up.

## Privacy policy: what it needs to contain

A minimum list, taken from what Meta checks and what the LGPD asks for. Adapt it to your case.

1. Who is responsible and how to reach them.
2. What data you receive through Meta: name, identifier or phone number of the person writing, message content, media, data of the connected Page or number.
3. What you use it for: showing and answering conversations on behalf of the company that connected.
4. Who you share it with: hosting providers, for example.
5. How long you keep it.
6. How someone requests deletion of their data.
7. That you do not sell the data and do not use it for any other purpose.

If your policy says one thing and your App Review video shows another, that is where the rejection comes from.

## Deauthorization

> **From the documentation.** When someone removes your app in their Facebook settings, Meta makes a `POST` to the deauthorize URL with a `signed_request` field.

What to do when you receive it:

1. Validate the `signed_request` (below).
2. Find the connections created by that user (`user_id`).
3. Deactivate them and delete the tokens.
4. Respond 200.

The token is already dead on Meta's side. This notice exists so your system stops showing "Connected".

The callback is optional. Without it, your system finds out the slow way: on the first send or the first renewal, when Meta responds `190` ([chapter 14](14-tokens.md)).

**What this kit does, exactly.** The route is `POST /compliance/deauthorize`, in [`packages/server/src/routes/compliance.ts`](../../packages/server/src/routes/compliance.ts):

1. It validates the `signed_request`. If it does not match, it responds 400 and touches nothing.
2. It finds the connections whose `authorized_by_user_id` column is the request's `user_id`.
3. On those connections: it changes the status to `revoked`, with the reason `deauthorized`, and deletes the stored token and PIN.
4. It deletes the Page choices that person left half done, with the tokens that were in them ([chapter 11](11-instagram.md), step 7).
5. It responds 200 with the number of connections revoked.

The notice may arrive after the same person has logged in again. So it only counts for what existed at the time of the removal (`issued_at`, inside the `signed_request`): a connection activated after that stays as it is. Data deletion does not make this distinction: it deletes everything from that person.

What it does **not** do:

- **It does not delete history.** Conversations, messages and events stay in the database. Only data deletion, below, deletes them.
- It does not call Meta. The Page subscription (`subscribed_apps`) is not removed, not least because the token is no longer valid.
- It does not notify anyone. The change shows up in the connection's status in `GET /connections`.
- Do not count on it for WhatsApp. The Embedded Signup token belongs to the customer's portfolio, not to a person, and the documentation does not say that Meta calls this callback for it. The server stores the user that `debug_token` reports, on WhatsApp too, and if the request comes with that user the connection is found. Just do not plan around it.

On WhatsApp, the notice comes from the `account_update` webhook, with `PARTNER_REMOVED` or `PARTNER_APP_UNINSTALLED` ([chapter 08](08-whatsapp-connection.md)). The first one we handled in production. In the kit, the handler marks that WABA's connections as `disconnected` and deletes the token, also without touching the history.

## Data deletion

> **From the documentation.** When someone requests deletion of their data through Facebook, Meta makes a `POST` to the callback URL with `signed_request`. Your response must be a JSON with a tracking URL and a confirmation code:
>
> ```json
> { "url": "https://app.example.com/deletion/ABC123", "confirmation_code": "ABC123" }
> ```

What to do:

1. Validate the `signed_request`.
2. Record the request with a random confirmation code.
3. Delete or anonymize what belongs to that Meta user: tokens, connections and profile data.
4. Respond with the URL and the code.
5. The tracking URL shows the state of the request, without a login and without exposing personal data.

Pay attention to who the "user" is here. This callback is about the person who **logged in with Facebook** on your system, that is, whoever connected the Page. It is not about the consumer who sent a message to the company. A consumer's deletion request arrives another way: they ask the company, and the company needs a way to delete that contact in your system.

The simplest alternative, also accepted by Meta: a URL with instructions on how to request deletion. It **replaces** the automatic callback: with the instructions URL registered, you do not need the route. It is good enough to start with. The automatic callback is better.

**What this kit does, exactly.** The route is `POST /compliance/data-deletion`, in the same file:

1. It validates the `signed_request`. If it does not match, it responds 400.
2. In a single transaction, it **deletes** the connections whose `authorized_by_user_id` column is the request's `user_id`. Everything that depends on them in the database goes too: conversations, messages, `inbox` events and `outbox` sends. Those conversations' lanes in `queue_lanes` and the half-done Page choices are also deleted. If the transaction runs into a worker holding the same rows, it is run again (`retryOnDeadlock`, in [`packages/server/src/db.ts`](../../packages/server/src/db.ts)).
3. It writes a row in `deletion_requests` with the confirmation code, the state `completed` and the number of connections deleted. That row does not store who asked.
4. It responds with the tracking URL and the code, in the format Meta expects (`buildDataDeletionResponse`).

The tracking URL is `GET /compliance/data-deletion/:code`. It is public and returns a JSON with the code, the state and the dates, without personal data. It is JSON, not a page: if you want something readable for the person, write the page.

The difference between the two callbacks, in one line: **deauthorization keeps the history and only turns the connection off. Only data deletion deletes.**

The limits of this route:

- Deletion is immediate and happens in the request itself. There is no queue, deadline or intermediate state.
- The same limitation as deauthorization applies: do not count on it to find a WhatsApp connection.
- It does not call Meta and does not remove the Page subscription.
- Receipts waiting in `pending_statuses` are not deleted here. They only have the message ID and the status, and they disappear by themselves after one day, or after 8 when they report a deletion.
- Deleting the data of **one contact** (the consumer who wrote to the company) is not implemented.

## Validating the `signed_request`

> **From the documentation.** The `signed_request` is two parts separated by a dot: `signature.payload`, both in base64 for URLs.

1. Split at the dot.
2. Decode the signature (base64 for URLs, without padding).
3. Compute the HMAC-SHA256 of the **second part, as it came**, with the app secret.
4. Compare in constant time.
5. Only then decode the payload and read `user_id` and `algorithm`.
6. Refuse it if `algorithm` is not `HMAC-SHA256`.

Without this validation, anyone on the internet can call your URL and delete a customer's connection.

**What this kit does.** The validation is `parseSignedRequest`, in [`packages/core/src/compliance.ts`](../../packages/core/src/compliance.ts), which follows the six steps above and also accepts an age limit for the request (`maxAgeSeconds`, off by default, and the example server does not turn it on). In the same file: `signedRequestFromForm` takes the field out of the form body, `generateConfirmationCode` generates the code and `buildDataDeletionResponse` builds the response, refusing any URL that is not `https`. The routes are in `complianceRoutes`, in [`packages/server/src/routes/compliance.ts`](../../packages/server/src/routes/compliance.ts), and they do not ask for the API key: the credential is the `signed_request` itself.

## Data handling declaration

In App Review, Meta asks how the app handles data: who the processors are, in which countries the data is kept and whether there are requests from public authorities. There is also the yearly data use check (`Data Use Checkup`), where you reconfirm that you use each permission.

Answer with what is true today. A permission you declared and do not use is the one Meta takes away.

## LGPD, in broad terms

Without promising compliance, the points that touch this integration:

| Point | In practice |
|---|---|
| Roles | The company that serves the customers is usually the controller. You, who provide the system, are usually the processor. That calls for a contract that says so |
| Purpose | Use the messages for customer service. Reusing them for something else (training a model, selling a list) calls for another legal basis |
| Minimization | Do not store what you do not use. The raw webhook event has more data than the screen shows |
| Retention | Set a time limit for the raw event, for the media and for the conversation. "Forever" is not a time limit |
| Data subject rights | The company needs to be able to find, export and delete a contact's data |
| Security | Encrypted tokens, access per account, no personal data in logs |
| Incident | Have a way to know which accounts were affected |
| Sensitive data | Health, for example, has stricter rules. A clinic's customer service by message falls here |
| International transfer | The data goes through Meta, outside Brazil. Say so in the policy |

On the code side, what the kit does to help:

- Every write carries the identifier of the owning account, and the API's reads are filtered by it.
- The webhook event sits in a separate table (`inbox`), with cleanup: events already processed are deleted after `INBOX_RETENTION_DAYS` (30 by default), by the function `housekeeping`, in [`packages/server/src/connections/refresh.ts`](../../packages/server/src/connections/refresh.ts). Events in the final failure state are not deleted, so you can look at them.
- The content of a deleted message disappears right away from `messages` and, if it was sent through the API, from the `outbox` too. The original event stays in the `inbox` until that cleanup.
- Tokens encrypted with a key outside the database.
- Logs without message body, phone number or token.

Conversations and messages do **not** have a cleanup time limit in the example. They stay until someone deletes them.

What the kit does **not** do for you: contract, policy, record of processing operations, the right retention period for your business and responses to data subjects.

## Consent for messages you start

On WhatsApp, Meta's policy asks that the person has agreed to receive messages from the company before a marketing template. This is independent of the LGPD, and both apply at the same time.

Store, per contact, when and how the consent was given. And respect the opt-out: the "Stop promotions" button ("Parar promoções") and the error `131050` say that the person has opted out ([chapter 09](09-whatsapp-messages.md)).

## Next step

The production checklist: [chapter 17](17-production-checklist.md).
