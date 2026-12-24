-- Numbers that stay in the WhatsApp Business app (coexistence).

alter table connections add column coexistence boolean not null default false;

-- What the phone app still has to share. Meta takes each request once, within 24 hours of the
-- signup, so what was not asked yet is kept here and not only in memory.
create table app_syncs (
  connection_id uuid not null references connections (id) on delete cascade,
  account_id uuid not null references accounts (id) on delete cascade,
  kind text not null check (kind in ('contacts', 'history')),
  -- `requested`: Meta accepted, webhooks are on the way. `declined`: the owner chose not to
  -- share. Contacts have no end mark, so they stay `requested`.
  status text not null default 'pending'
    check (status in ('pending', 'requested', 'completed', 'declined', 'failed')),
  -- When Meta says the number was onboarded. Another value means a new signup, and a new chance.
  onboarded_at timestamptz,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  -- What Meta support asks for.
  request_id text,
  progress integer,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (connection_id, kind)
);

create index app_syncs_pending on app_syncs (account_id, next_attempt_at) where status = 'pending';

-- The address book of the phone. `full_name` is what the business calls the person, while
-- `conversations.contact_name` is what the person calls themselves: show the first when it exists.
create table contacts (
  account_id uuid not null references accounts (id) on delete cascade,
  connection_id uuid not null references connections (id) on delete cascade,
  -- Same rule as conversations.contact_external_id: the phone number, or the user id without it.
  external_id text not null,
  phone text,
  user_id text,
  username text,
  full_name text,
  first_name text,
  -- Removed on the phone. The row stays, without names, so that late news does not undo it.
  removed_at timestamptz,
  synced_at timestamptz not null,
  primary key (connection_id, external_id)
);

create index contacts_account on contacts (account_id);
create index contacts_user on contacts (connection_id, user_id) where user_id is not null;
