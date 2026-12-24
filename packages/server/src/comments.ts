import type { CommentEvent } from '@meta-messaging-kit/core'
import type { Tx } from './db.ts'
import { partyName, upsertConversation } from './messages.ts'
import type { Job } from './queue/worker.ts'

/**
 * Stores what happened to a comment. An edit or a removal may come before the comment itself:
 * each one creates the row, and what comes later only fills what is missing.
 */
export async function storeComment(tx: Tx, job: Job, event: CommentEvent): Promise<void> {
  const { comment } = event
  const at = new Date(event.timestamp ?? Date.now())
  const removed = comment.action === 'removed'
  const editedAt = comment.action === 'edited' ? at : null
  await tx`
    insert into comments
      (account_id, connection_id, channel, external_id, parent_external_id, post_external_id,
       author_external_id, author_name, text, own, live, ad_external_id, commented_at,
       edited_at, deleted_at)
    values
      (${job.accountId}, ${job.connectionId}, ${job.channel}, ${comment.id}, ${comment.parentId},
       ${comment.postId}, ${event.from?.id ?? null}, ${removed ? null : partyName(event.from)},
       ${removed ? null : comment.text}, ${comment.own}, ${comment.live}, ${comment.adId},
       ${comment.createdAt === null ? null : new Date(comment.createdAt)},
       ${editedAt}, ${removed ? at : null})
    on conflict (account_id, channel, external_id) do update set
      parent_external_id = coalesce(comments.parent_external_id, excluded.parent_external_id),
      post_external_id = coalesce(comments.post_external_id, excluded.post_external_id),
      author_external_id = coalesce(comments.author_external_id, excluded.author_external_id),
      own = comments.own or excluded.own,
      ad_external_id = coalesce(comments.ad_external_id, excluded.ad_external_id),
      commented_at = coalesce(comments.commented_at, excluded.commented_at),
      deleted_at = coalesce(comments.deleted_at, excluded.deleted_at),
      edited_at = greatest(comments.edited_at, excluded.edited_at),
      author_name = case
        when coalesce(comments.deleted_at, excluded.deleted_at) is null
        then coalesce(comments.author_name, excluded.author_name) end,
      text = case
        when coalesce(comments.deleted_at, excluded.deleted_at) is not null then null
        when comments.edited_at is null or excluded.edited_at >= comments.edited_at
        then excluded.text
        else comments.text end`
}

/**
 * The private reply went out, and Meta told the id of the person. From here on it is a
 * conversation like any other. The window stays closed: only an answer opens it.
 */
export async function openConversation(tx: Tx, job: Job, contactId: string): Promise<void> {
  const conversationId = await upsertConversation(tx, {
    accountId: job.accountId,
    connectionId: job.connectionId,
    channel: job.channel,
    contactId,
    at: new Date(),
  })
  await tx`
    update messages set conversation_id = ${conversationId}
    where id = ${job.messageId} and account_id = ${job.accountId}`
  // Meta does not show the profile of someone who only commented. The comment has the name.
  await tx`
    update conversations v
    set contact_name = m.author_name,
        contact_username = case when m.channel = 'instagram' then m.author_name end
    from comments m
    where v.id = ${conversationId} and v.contact_name is null and v.account_id = ${job.accountId}
      and m.reply_message_id = ${job.messageId} and m.account_id = v.account_id`
}
