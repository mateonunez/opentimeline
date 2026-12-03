'use client'
import type { ConversationState, Principal, TimelineEvent } from '@opentimeline/events'
import { BadgeCheck, Bell, CheckCheck } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useId, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { timelineDate } from '@/lib/date'
import { routes } from '@/lib/routes'
import { Button, ButtonGroup } from './ui/button'

const ACK_HELP =
  'Visible to organization members. Acknowledges information; it does not accept a task or approve an action.'
const READ_HELP = 'Only for you: the bell and Following stop counting this story until something new arrives.'

/** One conversation state for the end-of-story controls and the same actions in the story's top menu. */
export function useConversationControls(event: TimelineEvent, enabled = true) {
  const [state, setState] = useState<ConversationState | null>(null),
    [ack, setAck] = useState(event.acknowledged),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!enabled) return
    void clientApi<ConversationState>(`events/${event.id}/conversation`)
      .then(setState)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not read conversation state.'))
  }, [enabled, event.id])
  async function change(action: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError('')
    try {
      await action()
      setState(await clientApi(`events/${event.id}/conversation`))
      setNotice(success)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update conversation.')
    } finally {
      setBusy(false)
    }
  }
  const follow = () =>
    state &&
    change(
      () => clientApi(`events/${event.id}/conversation`, 'PUT', { subscribed: !state.subscribed }),
      state.subscribed
        ? 'Unfollowed. Mentions and replies to you still reach your bell.'
        : 'Following. New contributions will appear under the bell.',
    )
  const markRead = () =>
    state &&
    change(
      () => clientApi(`events/${event.id}/conversation`, 'PUT', { readSequence: state.latestSequence }),
      state.subscribed
        ? 'Marked read. This story leaves your bell until something new arrives; you still follow it.'
        : 'Marked read. You do not follow this story, so only mentions and replies to you will bring it back.',
    )
  const acknowledge = () =>
    change(async () => {
      await clientApi(`events/${event.id}/ack`, 'PUT', { active: !ack })
      setAck(!ack)
    }, 'Acknowledgement updated.')
  return { event, state, ack, error, notice, busy, follow, markRead, acknowledge }
}
export type ConversationControlsState = ReturnType<typeof useConversationControls>

/** Follow, read and acknowledge at the top of a long story; results show in the end-of-story controls. */
export function ConversationMenuItems({ controls }: { controls: ConversationControlsState }) {
  const { event, state, ack, busy } = controls
  if (!state) return null
  return (
    <>
      <button type="button" disabled={busy} aria-pressed={state.subscribed} onClick={() => void controls.follow()}>
        <Bell size={16} aria-hidden="true" fill={state.subscribed ? 'currentColor' : 'none'} />
        {state.subscribed ? 'Unfollow story' : 'Follow story'}
      </button>
      {state.unread && (
        <button type="button" disabled={busy} title={READ_HELP} onClick={() => void controls.markRead()}>
          <CheckCheck size={16} aria-hidden="true" /> Mark read
        </button>
      )}
      {!event.deleted && (
        <button
          type="button"
          disabled={busy}
          aria-pressed={ack}
          title={ACK_HELP}
          onClick={() => void controls.acknowledge()}
        >
          <BadgeCheck size={16} aria-hidden="true" /> {ack ? 'Remove acknowledgement' : 'Acknowledge'}
        </button>
      )}
    </>
  )
}

export function ConversationControls({ controls }: { controls: ConversationControlsState }) {
  const { event, state, ack, error, notice, busy } = controls
  const helpId = useId()
  return (
    <section className="conversation-controls" aria-label="End of story: follow, read and acknowledge">
      {state && (
        <>
          {/* Finishing the story leads; following and acknowledging are lasting choices beside it. */}
          <div className="conversation-control-row">
            {state.unread && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                title={READ_HELP}
                aria-describedby={helpId}
                onClick={() => void controls.markRead()}
              >
                <CheckCheck size={16} aria-hidden="true" />
                Mark read
              </Button>
            )}
            <ButtonGroup>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-pressed={state.subscribed}
                onClick={() => void controls.follow()}
              >
                <Bell size={16} aria-hidden="true" fill={state.subscribed ? 'currentColor' : 'none'} />
                {state.subscribed ? 'Following' : 'Follow'}
              </Button>
              {!event.deleted && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-pressed={ack}
                  aria-describedby={helpId}
                  title={ACK_HELP}
                  onClick={() => void controls.acknowledge()}
                >
                  <BadgeCheck size={16} aria-hidden="true" />
                  {ack ? 'Acknowledged' : 'Acknowledge'}
                </Button>
              )}
            </ButtonGroup>
            {/* Two different facts, said once in plain words: reading is private, acknowledging is seen by others. */}
            {!event.deleted && (
              <p id={helpId} className="conversation-control-help">
                Mark read is just for you. Acknowledge tells the author and the workspace that you have seen this.
              </p>
            )}
          </div>
          {state.acknowledgementCount > 0 && (
            <details>
              <summary>{state.acknowledgementCount} acknowledged this information</summary>
              <ul className="version-list">
                {state.acknowledgements.map((a) => (
                  <li key={a.actorId}>
                    <strong>{a.name}</strong> · <time dateTime={a.at}>{timelineDate(a.at, 'full')}</time>
                  </li>
                ))}
              </ul>
              {state.acknowledgementCount > 25 && <p className="field-help">Showing the latest 25 acknowledgements.</p>}
            </details>
          )}
          {state.versions.length > 1 && (
            <details>
              <summary>
                Version history · {state.versions.length}
                {state.versions.length === 50 ? '+' : ''}
              </summary>
              <ol className="version-list">
                {state.versions.map((v, i) => (
                  <li key={v.id}>
                    <Link href={routes.event(v.id)}>
                      {i === 0 ? 'Latest revision' : 'Earlier revision'} · {timelineDate(v.time, 'full')}
                    </Link>
                    {v.correctionReason && <p>{v.correctionReason}</p>}
                    {v.deleted && <span>Deleted</span>}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <p role="status" className="conversation-read-note">
        {notice ||
          (state && !state.unread
            ? state.subscribed
              ? 'You are up to date. New contributions will appear under the bell.'
              : 'You are up to date. Follow to see new contributions under the bell.'
            : '')}
      </p>
    </section>
  )
}

/** Correction is available only to the author of an original, current post. */
export function canCorrect(event: TimelineEvent, principal: Principal) {
  return (
    !event.deleted &&
    !event.origin &&
    !event.parentId &&
    !event.supersededById &&
    event.actor.id === principal.actor.id &&
    principal.actor.role !== 'reader'
  )
}
