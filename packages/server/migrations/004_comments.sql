-- Comments on the posts of a Page or of an Instagram account, and the private reply to each one.
create table comments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts (id) on delete cascade,
  connection_id uuid not null references connections (id) on delete cascade,
  channel text not null check (channel in ('instagram', 'messenger')),
  external_id text not null,
  -- The comment this one answers, and the post or media both are on.
  parent_external_id text,
  post_external_id text,
  author_external_id text,
  -- Name on Facebook, username on Instagram.
  author_name text,
  -- Null when the comment has only a picture, and once it is deleted.
  text text,
  -- Written by the Page or by the Instagram account itself.
  own boolean not null default false,
  live boolean not null default false,
  ad_external_id text,
  commented_at timestamptz,
  edited_at timestamptz,
  deleted_at timestamptz,
  -- Meta takes one private reply per comment. A failed one gives its place to the next.
  reply_message_id uuid references messages (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (account_id, channel, external_id)
);

create index comments_connection on comments (connection_id, commented_at desc);
create index comments_reply on comments (reply_message_id) where reply_message_id is not null;

-- The id to talk to who commented comes in the answer of the private reply. Until then that
-- message belongs to no conversation.
alter table messages alter column conversation_id drop not null;
