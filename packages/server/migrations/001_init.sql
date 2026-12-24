-- Single tenant by design: one row in accounts. Every other table carries account_id and
-- every query filters by it, so going multi tenant is a matter of creating more accounts.

create table accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

insert into accounts (name) values ('default');

create table connections (
  id uuid primary key,
  account_id uuid not null references accounts (id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'instagram', 'messenger')),
  -- What webhooks are addressed to: phone number id, Instagram account id or Page id.
  external_account_id text not null,
  -- WhatsApp: the WABA id. Instagram: the Facebook Page the account is linked to.
  external_parent_id text,
  display_name text,
  -- Vault format (see src/vault.ts). Null once the connection is disconnected or revoked.
  encrypted_token text,
  -- WhatsApp two step verification PIN, in the same vault format. Meta never returns it.
  encrypted_pin text,
  token_expires_at timestamptz,
  -- Null while debug_token has not told the expiry and the person behind the token.
  token_checked_at timestamptz,
  -- `blocked`: the token works and webhooks still arrive, but Meta refuses to send until
  -- someone fixes billing, registration or a restriction. `needs_reauth`: the token is dead.
  status text not null default 'active'
    check (status in ('active', 'blocked', 'needs_reauth', 'disconnected', 'revoked')),
  status_reason text,
  -- A refusal about something older than this was already dealt with.
  activated_at timestamptz not null default now(),
  -- App scoped id the token speaks for. The deauthorize and data deletion callbacks identify
  -- people by it. On WhatsApp the token belongs to the customer's business, so the removal is
  -- reported by the account_update webhook instead.
  authorized_by_user_id text,
  last_refreshed_at timestamptz,
  last_refresh_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, channel, external_account_id)
);

create index connections_lookup on connections (channel, external_account_id);
create index connections_parent on connections (channel, external_parent_id);
create index connections_authorized_by on connections (authorized_by_user_id);

create table oauth_nonces (
  nonce text primary key,
  account_id uuid not null references accounts (id) on delete cascade,
  purpose text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- What a person granted in the Page login, waiting for them to choose what to connect. It holds
-- Page tokens, so it is encrypted (see src/connections/pages.ts), can be used for 15 minutes and
-- is deleted as soon as the choice is made, or within a minute after that time.
create table page_selections (
  id uuid primary key,
  account_id uuid not null references accounts (id) on delete cascade,
  channel text not null check (channel in ('instagram', 'messenger')),
  authorized_by_user_id text,
  encrypted_grant text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table conversations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts (id) on delete cascade,
  connection_id uuid not null references connections (id) on delete cascade,
  channel text not null,
  -- Phone number or business scoped user id on WhatsApp, scoped user id on Page channels.
  contact_external_id text not null,
  contact_name text,
  -- Last message written BY THE CUSTOMER. The 24 hour window is counted from here.
  last_inbound_at timestamptz,
  last_message_at timestamptz,
  -- Page channels: everything sent up to here was delivered, or read. Kept because the receipt
  -- can arrive before the message it covers is stored.
  delivered_until timestamptz,
  read_until timestamptz,
  created_at timestamptz not null default now(),
  unique (connection_id, contact_external_id)
);

create index conversations_account on conversations (account_id);

create table messages (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts (id) on delete cascade,
  connection_id uuid not null references connections (id) on delete cascade,
  conversation_id uuid not null references conversations (id) on delete cascade,
  channel text not null,
  direction text not null check (direction in ('inbound', 'outbound')),
  -- wamid or mid. Unique per account, never globally.
  external_id text,
  type text not null,
  content jsonb not null,
  status text not null
    check (status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  error_code integer,
  error_reason text,
  reaction text,
  deleted_at timestamptz,
  -- Meta's timestamp for the message, which can be hours older than created_at.
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index messages_external_id on messages (account_id, channel, external_id)
  where external_id is not null;
create index messages_conversation on messages (conversation_id, occurred_at);

-- A receipt can arrive before the send response is stored, or before the echo of a message
-- written in the phone app, and a deletion can arrive before the message it takes back. They
-- wait here until a message gets that external id.
create table pending_statuses (
  id bigserial primary key,
  account_id uuid not null references accounts (id) on delete cascade,
  channel text not null,
  external_id text not null,
  status text not null check (status in ('sent', 'delivered', 'read', 'failed', 'deleted')),
  error_code integer,
  created_at timestamptz not null default now()
);

create index pending_statuses_lookup on pending_statuses (account_id, channel, external_id);

-- One lane per conversation and queue. A worker must hold the lane to process an event of
-- that conversation, which is what keeps two events of one conversation from running at once.
create table queue_lanes (
  queue text not null check (queue in ('inbox', 'outbox')),
  account_id uuid not null references accounts (id) on delete cascade,
  lane_key text not null,
  busy boolean not null default false,
  busy_since timestamptz,
  primary key (queue, account_id, lane_key)
);

create table inbox (
  id bigserial primary key,
  account_id uuid not null references accounts (id) on delete cascade,
  connection_id uuid not null references connections (id) on delete cascade,
  channel text not null,
  kind text not null,
  -- Unique per account. A redelivery from Meta hits this index and becomes a no-op.
  dedupe_key text not null,
  lane_key text not null,
  -- Order inside the lane. Taken from Meta, not from the arrival time.
  order_at timestamptz not null,
  -- The normalized event, with the raw payload inside. Personal data: keep access tight.
  payload jsonb not null,
  state text not null default 'pending'
    check (state in ('pending', 'processing', 'done', 'dead')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (account_id, channel, dedupe_key)
);

create index inbox_pending on inbox (account_id, lane_key, order_at, id) where state = 'pending';
create index inbox_processing on inbox (locked_at) where state = 'processing';

create table outbox (
  id bigserial primary key,
  account_id uuid not null references accounts (id) on delete cascade,
  connection_id uuid not null references connections (id) on delete cascade,
  message_id uuid not null references messages (id) on delete cascade,
  channel text not null,
  -- The Idempotency-Key header of POST /messages.
  idempotency_key text not null,
  request_hash text not null,
  lane_key text not null,
  order_at timestamptz not null default now(),
  -- The body for Meta, built and validated when the request was accepted.
  payload jsonb not null,
  state text not null default 'pending'
    check (state in ('pending', 'processing', 'done', 'dead')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (account_id, idempotency_key)
);

create index outbox_pending on outbox (account_id, lane_key, order_at, id) where state = 'pending';
create index outbox_processing on outbox (locked_at) where state = 'processing';

create table deletion_requests (
  confirmation_code text primary key,
  account_id uuid not null references accounts (id) on delete cascade,
  status text not null check (status in ('pending', 'completed')),
  connections_deleted integer not null default 0,
  requested_at timestamptz not null default now(),
  completed_at timestamptz
);

create function notify_queue() returns trigger language plpgsql as $$
begin
  perform pg_notify('queue_' || tg_table_name, '');
  return null;
end;
$$;

create trigger inbox_notify after insert on inbox
  for each statement execute function notify_queue();

create trigger outbox_notify after insert on outbox
  for each statement execute function notify_queue();
