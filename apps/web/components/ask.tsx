'use client'
import type { AskState, Person, Principal } from '@opentimeline/events'
import { Check, Clock, MessageCircleQuestion, Minus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { agentAvailability, permissionAllowed, permissionCommand } from '@/lib/ask-target'
import { clientApi } from '@/lib/client-api'
import { openFor } from '@/lib/date'
import { routes } from '@/lib/routes'
import { useTimelineNow } from './event-time'
import { Button } from './ui/button'

const failureHint: Record<string, string> = {
  CONTEXT_LIMIT: 'The question and its context are too large. Choose fewer or shorter sources before asking again.',
  CONTEXT_CHANGED:
    'Some captured sources are no longer available. Review the thread and selected sources before asking again.',
  CONTEXT_INVALID: 'The responder could not verify the captured context. Ask again for a fresh capture.',
  ASK_EXPIRED: 'Request expired.',
  JOB_FAILED: 'The job stopped before it finished. The run below shows how far it got.',
  JOB_UNAVAILABLE: 'The responder cannot run this job right now.',
}

/** One button per choice an agent offered when it asked this person (ADR 0039); a reply in the thread also answers. */
export function AskChoices({
  askId,
  options,
  onAnswered,
}: {
  askId: string
  options: string[]
  onAnswered: (choice: string) => void
}) {
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('')
  return (
    <div className="ask-choices">
      {options.map((option) => (
        <Button
          key={option}
          variant="outline"
          size="sm"
          loading={busy === option}
          disabled={Boolean(busy)}
          onClick={async () => {
            setBusy(option)
            setError('')
            try {
              await clientApi(`asks/${askId}/answer`, 'POST', { text: option, choice: option })
              onAnswered(option)
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Could not answer. Retry safely.')
            } finally {
              setBusy('')
            }
          }}
        >
          {option}
        </Button>
      ))}
      {error && (
        <span role="alert" className="form-error">
          {error}
        </span>
      )}
    </div>
  )
}

export function AskStatus({
  ask,
  people,
  principal,
  answerVisible = false,
}: {
  ask: AskState
  people: Person[]
  principal: Principal
  answerVisible?: boolean
}) {
  const [currentAsk, setCurrentAsk] = useState(ask),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => setCurrentAsk(ask), [ask])
  const responder = people.find((p) => p.id === currentAsk.targetActorId)
  const now = useTimelineNow() === null ? null : Date.now()
  const awaitingContact = responder?.kind === 'agent' && agentAvailability(responder, now).state === 'unconfirmed'
  // An agent asking a person (ADR 0039) waits on them; there is no job, lease or queue to pick it up.
  const person = responder?.kind === 'human',
    mine = currentAsk.targetActorId === principal.actor.id
  const requester = people.find((p) => p.id === currentAsk.requesterActorId)?.name ?? 'An agent'
  const target = responder?.name ?? (person ? 'Person' : 'Agent')
  const job = currentAsk.job
    ? (responder?.askJobs?.find((j) => j.name === currentAsk.job)?.title ?? currentAsk.job)
    : undefined
  const pending = ['queued', 'claimed'].includes(currentAsk.state)
  const label = {
    queued: person
      ? mine
        ? `${requester} is waiting for your answer`
        : `Waiting for ${target}`
      : job
        ? `Waiting for ${target} to run ${job}`
        : `Waiting for ${target}`,
    claimed: job
      ? `${target} is running ${job}${currentAsk.progress ? ` · ${currentAsk.progress}` : ''}`
      : `${target} picked up ${currentAsk.requesterActorId === principal.actor.id ? 'your' : 'the'} question`,
    answered: currentAsk.choice
      ? `${target} chose “${currentAsk.choice}”`
      : job
        ? `${target} ran ${job}`
        : `Answered by ${target}`,
    failed: `${target} could not answer`,
    cancelled: 'Cancelled',
  }[currentAsk.state]
  return (
    <div className="ask-status" role="status">
      <MessageCircleQuestion size={14} aria-hidden="true" />
      <span className="ask-status-copy">
        <span>
          {label}
          {currentAsk.state === 'failed' && currentAsk.errorCode
            ? ` · ${failureHint[currentAsk.errorCode] ?? 'Try again later.'}`
            : ''}
        </span>
        {currentAsk.state === 'queued' &&
          (person ? (
            currentAsk.expiresAt && (
              <span className="ask-queue-help">
                {mine ? 'Choose an answer or reply in your own words. ' : ''}Open for {openFor(currentAsk.expiresAt)}.
              </span>
            )
          ) : (
            <span className="ask-queue-help">
              {currentAsk.errorCode === 'PROVIDER_UNAVAILABLE'
                ? 'The responder was temporarily unavailable and will retry automatically.'
                : awaitingContact
                  ? 'Responder contact is unconfirmed. Your question stays queued.'
                  : 'Not picked up yet. You can return to this conversation later.'}
            </span>
          ))}
        {currentAsk.state === 'queued' && mine && Boolean(currentAsk.options?.length) && (
          <AskChoices
            askId={currentAsk.id}
            options={currentAsk.options!}
            onAnswered={(choice) => setCurrentAsk((current) => ({ ...current, state: 'answered', choice }))}
          />
        )}
        {Boolean(currentAsk.sourceEventIds?.length) && (
          <details className="ask-selected-sources">
            <summary>
              {currentAsk.sourceEventIds!.length} additional{' '}
              {currentAsk.sourceEventIds!.length === 1 ? 'source' : 'sources'} selected
            </summary>
            <ol>
              {currentAsk.sourceEventIds!.map((id, index) => (
                <li key={id}>
                  <a href={routes.event(id)}>Selected contribution {index + 1}</a>
                </li>
              ))}
            </ol>
          </details>
        )}
      </span>
      {Boolean(currentAsk.permissions?.length) && (
        <RunLog
          ask={currentAsk}
          agent={target}
          principal={principal}
          onAnswered={(id, choice) =>
            setCurrentAsk((current) => ({
              ...current,
              permissions: current.permissions?.map((p) => (p.id === id ? { ...p, state: 'answered', choice } : p)),
            }))
          }
        />
      )}
      {currentAsk.state === 'answered' && currentAsk.responseId && !answerVisible && (
        <a href={routes.event(currentAsk.responseId)}>View answer</a>
      )}
      {pending &&
        !mine &&
        principal.actor.kind === 'human' &&
        principal.actor.role !== 'reader' &&
        (ask.requesterActorId === principal.actor.id || ['owner', 'admin'].includes(principal.actor.role)) && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Cancel Ask request"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError('')
              try {
                const result = await clientApi<{ state: AskState['state']; responseId: string | null }>(
                  `asks/${ask.id}`,
                  'DELETE',
                )
                setCurrentAsk((current) => ({ ...current, state: result.state, responseId: result.responseId }))
              } catch {
                setError('Could not cancel. Refresh the conversation.')
              } finally {
                setBusy(false)
              }
            }}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        )}
      {error && <span role="alert">{error}</span>}
    </div>
  )
}
export function useAskRefresh(
  id: string | undefined,
  pending: boolean,
  refresh: (signal: AbortSignal) => Promise<void>,
  intervalMs = 2000,
) {
  const callback = useRef(refresh)
  useEffect(() => {
    callback.current = refresh
  }, [refresh])
  useEffect(() => {
    if (!id || !pending) return
    const controller = new AbortController()
    let active = true,
      running = false,
      timer: ReturnType<typeof setTimeout>
    function schedule(delay: number) {
      if (active && !running && document.visibilityState === 'visible') timer = setTimeout(() => void run(), delay)
    }
    async function run() {
      if (!active || running || document.visibilityState !== 'visible') return
      running = true
      try {
        await callback.current(controller.signal)
      } catch {
        // Keep the last successfully read state on temporary failures.
      } finally {
        running = false
        schedule(intervalMs)
      }
    }
    function visibility() {
      clearTimeout(timer)
      schedule(0)
    }
    document.addEventListener('visibilitychange', visibility)
    schedule(1000)
    return () => {
      active = false
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [id, pending, intervalMs])
}

/**
 * A delegated job's permission requests, oldest first, as one compact log under its Ask (ADR 0043): what it asked to
 * run, and what its responsible person decided. A request still waiting on you offers its choices here too.
 */
function RunLog({
  ask,
  agent,
  principal,
  onAnswered,
}: {
  ask: AskState
  agent: string
  principal: Principal
  onAnswered: (id: string, choice: string) => void
}) {
  const state = (p: NonNullable<AskState['permissions']>[number]) =>
    p.state === 'answered'
      ? permissionAllowed(p.choice)
        ? { label: 'Allowed', icon: <Check size={12} aria-hidden="true" /> }
        : { label: 'Denied', icon: <X size={12} aria-hidden="true" /> }
      : p.state === 'queued'
        ? { label: 'Waiting', icon: <Clock size={12} aria-hidden="true" /> }
        : { label: p.state === 'cancelled' ? 'Withdrawn' : 'No answer', icon: <Minus size={12} aria-hidden="true" /> }
  return (
    <ol className="ask-run" aria-label={`What ${agent} asked to run`}>
      {ask.permissions!.map((p) => {
        const s = state(p)
        return (
          <li key={p.id} data-state={s.label.toLowerCase()}>
            <span className="ask-run-state">
              {s.icon}
              {s.label}
            </span>
            <code>{permissionCommand(p.request)}</code>
            {p.state === 'answered' && p.choice && <span className="ask-run-choice">{p.choice}</span>}
            {p.state === 'queued' && p.targetActorId === principal.actor.id && (
              <AskChoices askId={p.id} options={p.options} onAnswered={(choice) => onAnswered(p.id, choice)} />
            )}
          </li>
        )
      })}
    </ol>
  )
}
