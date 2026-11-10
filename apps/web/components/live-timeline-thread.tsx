'use client'
import type { Feed, Person, Principal, TimelineEvent } from '@opentimeline/events'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import { Button } from '@/components/ui/button'
import { withoutRunNoise } from '@/lib/conversation-replies'
import { ConversationReplies } from './conversation-replies'
import { ConversationUpdates } from './conversation-updates'

/** The open conversation: the post, its one reply composer and its replies. */
export function ThreadConversation({
  thread,
  post,
  threadActionError,
  canWrite,
  replyTarget,
  threadComposer,
  replies,
  threadBusy,
  threadError,
  people,
  principal,
  setReplies,
  setReplyTarget,
  focusThreadComposer,
  update,
  setRemove,
  replyPageBusy,
  olderReplies,
  replyPageError,
}: {
  thread: TimelineEvent
  post: (event: TimelineEvent, inDialog?: boolean) => ReactNode
  threadActionError: string
  canWrite: boolean
  replyTarget: TimelineEvent | null
  threadComposer: (thread: TimelineEvent) => ReactNode
  replies: Feed
  threadBusy: boolean
  threadError: string
  people: Person[]
  principal: Principal
  setReplies: Dispatch<SetStateAction<Feed>>
  setReplyTarget: (event: TimelineEvent | null) => void
  focusThreadComposer: () => void
  update: (event: TimelineEvent) => void
  setRemove: Dispatch<SetStateAction<TimelineEvent | null>>
  replyPageBusy: boolean
  olderReplies: () => Promise<void>
  replyPageError: string
}) {
  return (
    <>
      <ConversationUpdates key={`updates-${thread.id}`} eventId={thread.id} />
      {post(thread, true)}
      {threadActionError && (
        <p className="form-error" role="alert">
          {threadActionError}
        </p>
      )}
      {canWrite && !replyTarget && !thread.deleted && threadComposer(thread)}
      {withoutRunNoise(replies.items, thread).length > 0 && (
        <div className="conversation-divider">
          <h3>Replies</h3>
        </div>
      )}
      <div className="live-replies" aria-busy={threadBusy}>
        {threadBusy ? (
          <p role="status">Loading replies…</p>
        ) : (
          <>
            {threadError && <p role="alert">{threadError}</p>}
            <ConversationReplies
              items={replies.items}
              context={thread}
              people={people}
              principal={principal}
              onRepliesLoaded={(events) =>
                setReplies((current) => ({
                  ...current,
                  items: [...current.items, ...events.filter((e) => !current.items.some((known) => known.id === e.id))],
                }))
              }
              onReply={(event) => {
                setReplyTarget(event)
                focusThreadComposer()
              }}
              onUpdated={update}
              onDelete={setRemove}
              composer={
                canWrite && replyTarget && !replyTarget.deleted
                  ? { replyId: replyTarget.id, node: threadComposer(thread) }
                  : undefined
              }
            />
          </>
        )}
        {replies.nextCursor && (
          <Button variant="outline" loading={replyPageBusy} onClick={() => void olderReplies()}>
            Older replies
          </Button>
        )}
        {replyPageError && (
          <p className="form-error" role="alert">
            {replyPageError}
          </p>
        )}
      </div>
    </>
  )
}
