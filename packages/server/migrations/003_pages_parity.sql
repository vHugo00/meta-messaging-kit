-- One request can become several messages: a text above the limit of the channel, or a file and
-- its caption. They share the key and leave in the order of `part`.
alter table outbox add column part integer not null default 0;
alter table outbox drop constraint outbox_account_id_idempotency_key_key;
alter table outbox add constraint outbox_request_part unique (account_id, idempotency_key, part);

alter table messages add column edited_at timestamptz;

-- Edits and reactions wait for their message too. Both carry a value: the new text, or the emoji
-- (null when the reaction was taken back).
alter table pending_statuses drop constraint pending_statuses_status_check;
alter table pending_statuses add constraint pending_statuses_status_check
  check (status in ('sent', 'delivered', 'read', 'failed', 'deleted', 'edited', 'reaction'));
alter table pending_statuses add column value text;
alter table pending_statuses add column occurred_at timestamptz;
-- An edit holds what someone wrote, so it has to go when the connection is deleted.
alter table pending_statuses add column connection_id uuid
  references connections (id) on delete cascade;
create index pending_statuses_connection on pending_statuses (connection_id)
  where connection_id is not null;

-- Instagram and Messenger webhooks bring only an id: the name is asked for later. Null in
-- `name_next_attempt_at` means nobody asks again.
alter table conversations add column contact_username text;
alter table conversations add column name_attempts integer not null default 0;
alter table conversations add column name_next_attempt_at timestamptz default now();

create index conversations_without_name on conversations (account_id, name_next_attempt_at)
  where contact_name is null and channel <> 'whatsapp' and name_next_attempt_at is not null;
