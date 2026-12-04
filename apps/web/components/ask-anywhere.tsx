'use client'
import {
  credentialAllows,
  type Feed,
  findLeaks,
  type Person,
  type Principal,
  type Publish,
  PublishInput,
  publicationTexts,
  type TimelineEvent,
  textTitle,
} from '@opentimeline/events'
import { Value } from '@sinclair/typebox/value'
import { ArrowUpRight, Check, Copy, MessageCircleQuestion, Plus, Quote, SquarePen, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  addToBasket,
  askMessage,
  type BasketItem,
  basketLimit,
  basketSources,
  quoteMarkdown,
  restoreBasket,
} from '@/lib/ask-basket'
import { includeAskAnswers } from '@/lib/ask-replies'
import { agentAvailability, askRecipient, askTarget, canAnswerAsk } from '@/lib/ask-target'
import { ClientApiError, clientApi } from '@/lib/client-api'
import { contributorDescription } from '@/lib/compose-tools'
import { composerPublicationIssue } from '@/lib/composer-draft'
import { highlightPreview } from '@/lib/feed-state'
import { routes } from '@/lib/routes'
import { AgentAvailability, AgentSetupNote } from './agent-availability'
import { AskStatus, useAskRefresh } from './ask'
import { CitationScope, useCitationLookup } from './citation-link'
import { AskJobHint } from './event-composer-footer'
import { EventContent } from './event-content'
import { PersonAvatar } from './person-avatar'
import { ActionMenu } from './ui/action-menu'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Textarea } from './ui/input'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
let mounted = 0
/** Whether Ask anywhere is on this page, so a contribution's menu can offer it. */
export const askAnywhereReady = () => mounted > 0
/**
 * Opens the Ask dialog (the window event `opentimeline:ask`); `collect` only adds the contribution or quote.
 * `targetId` preselects who is asked, as an agent's profile page does.
 */
export function askAbout(detail: { eventId?: string; quote?: string; collect?: boolean; targetId?: string } = {}) {
  window.dispatchEvent(new CustomEvent('opentimeline:ask', { detail }))
}
function read<T>(key: string, fallback: T): T {
  try {
    const value = sessionStorage.getItem(key)
    return value ? JSON.parse(value) : fallback
  } catch {
    return fallback
  }
}
function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
/** A question whose outcome is unknown retries with its exact id and payload, as the composer does. */
function restoreIntent(value: unknown): { id: string; payload: string } | null {
  if (!value || typeof value !== 'object') return null
  const { id, payload } = value as Record<string, unknown>
  if (typeof id !== 'string' || !uuid.test(id) || typeof payload !== 'string' || payload.length > 96000) return null
  try {
    const parsed = JSON.parse(payload)
    return parsed && typeof parsed === 'object' && !('id' in parsed) && Value.Check(PublishInput, { ...parsed, id })
      ? { id, payload }
      : null
  } catch {
    return null
  }
}
const sourceTitle = (event?: TimelineEvent) =>
  !event
    ? 'Contribution'
    : event.deleted
      ? 'Deleted contribution'
      : (event.presentation?.title ?? (textTitle(event.content) ?? highlightPreview(event).text).slice(0, 140))

type AskAnywhereProps = { principal: Principal; people: Person[]; story?: TimelineEvent }

/** The floating Ask button, its chat dialog and the selected-text toolbar (ADR 0048, standard since ADR 0058). */
export function AskAnywhere(props: AskAnywhereProps) {
  const { principal } = props
  const enabled =
    principal.actor.kind === 'human' && principal.actor.role !== 'reader' && credentialAllows(principal, 'publish')
  return enabled ? <AskChat {...props} /> : null
}

function AskChat({ principal, people, story }: AskAnywhereProps) {
  const textId = useId()
  // A story page keeps its own chat; elsewhere one chat starts new stories.
  // Under timeline:draft: so sign-out clears the basket, draft and chat with the other drafts.
  const base = `timeline:draft:ask:${principal.organization.id}:${principal.actor.id}`,
    basketKey = `${base}:basket`,
    draftKey = `${base}:draft:${story?.conversationId ?? 'anywhere'}`,
    threadKey = `${base}:thread:${story?.conversationId ?? 'anywhere'}`
  const [open, setOpen] = useState(false),
    [ready, setReady] = useState(false),
    [basket, setBasket] = useState<BasketItem[]>([]),
    [thread, setThread] = useState<string[]>([]),
    [items, setItems] = useState<TimelineEvent[]>([]),
    [sources, setSources] = useState<TimelineEvent[]>([]),
    [text, setText] = useState(''),
    [targetId, setTargetId] = useState(''),
    [directory, setDirectory] = useState<{ key: string; people: Person[] }>(),
    [job, setJob] = useState(''),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [saved, setSaved] = useState(true),
    [error, setError] = useState(''),
    [leak, setLeak] = useState(''),
    [notice, setNotice] = useState(''),
    // On a story page the story is attached each time Ask opens; removing it asks outside the story instead.
    [detached, setDetached] = useState(false)
  const anchor = detached ? undefined : story
  const isUnquotedAnchor = (item: BasketItem) => item.eventId === anchor?.id && !item.quote
  const anchorLabel = anchor?.parentId ? 'This reply' : 'This story'
  const intent = useRef<{ id: string; payload: string } | null>(null),
    leakShown = useRef(''),
    leakAccepted = useRef(''),
    field = useRef<HTMLTextAreaElement>(null),
    threadView = useRef<HTMLDivElement>(null)
  const citations = useCitationLookup(threadView, open)
  const livePeople = directory?.key === base ? directory.people : people
  const suggested = useMemo(() => {
    const candidates = people.filter(canAnswerAsk)
    return (
      (story && askTarget(story, candidates)) ??
      candidates.find((p) => agentAvailability(p).state === 'recent') ??
      candidates[0]
    )
  }, [people, story])
  const agents = livePeople
    .filter(canAnswerAsk)
    .sort((a, b) => Number(agentAvailability(b).state === 'recent') - Number(agentAvailability(a).state === 'recent'))
  // People are notified, agents are asked (ADR 0038): the same two groups as the composer's picker.
  const persons = livePeople.filter((p) => p.kind === 'human' && p.id !== principal.actor.id && p.active !== false)
  const target = askRecipient(livePeople, targetId || suggested?.id, agents[0])
  const recipient = useRef<string | undefined>(undefined)
  recipient.current = targetId || target?.id
  const setupIncomplete = target?.kind === 'agent' && agentAvailability(target, null).state === 'setup'
  const blockedTarget = target?.kind === 'agent' && (setupIncomplete || !canAnswerAsk(target))
  const jobs = target?.kind === 'agent' ? (target.askJobs?.filter((j) => j.enabled) ?? []) : [],
    chosenJob = jobs.find((j) => j.name === job)
  const unavailableJob = target?.kind === 'agent' && Boolean(job) && !chosenJob
  function chooseJob(name: string) {
    if (target) setTargetId(target.id)
    setJob(name)
  }
  const questions = thread.flatMap((id) => items.filter((e) => e.id === id))
  const answerTo = (q: TimelineEvent) => items.find((e) => e.id === q.ask?.responseId && e.parentId === q.id)
  const storyId = questions[0]?.conversationId ?? anchor?.conversationId
  const stories = new Set(basket.map((i) => sources.find((s) => s.id === i.eventId)?.conversationId ?? i.eventId))

  useEffect(() => {
    mounted++
    setBasket(restoreBasket(read(basketKey, [])))
    const draft = read<Record<string, unknown>>(draftKey, {})
    if (typeof draft.text === 'string') setText(draft.text.slice(0, 6000))
    if (typeof draft.targetId === 'string') setTargetId(draft.targetId)
    if (typeof draft.job === 'string') setJob(draft.job)
    intent.current = restoreIntent(draft.intent)
    setUncertain(Boolean(intent.current))
    const ids = read<unknown>(threadKey, [])
    setThread(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && uuid.test(id)) : [])
    setReady(true)
    return () => {
      mounted--
    }
  }, [basketKey, draftKey, threadKey])
  useEffect(() => {
    if (ready) write(basketKey, basket)
  }, [ready, basketKey, basket])
  useEffect(() => {
    if (ready) write(threadKey, thread.slice(-30))
  }, [ready, threadKey, thread])
  // biome-ignore lint/correctness/useExhaustiveDependencies: uncertain marks when the prepared intent changed
  useEffect(() => {
    if (ready) setSaved(write(draftKey, { text, targetId, job, intent: intent.current }))
  }, [ready, draftKey, text, targetId, job, uncertain])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  // The `a` key, a contribution's menu and the selection toolbar all ask through this one window event.
  const collected = useRef(basket)
  collected.current = basket
  useEffect(() => {
    function onAsk(event: Event) {
      const detail = ((event as CustomEvent).detail ?? {}) as {
        eventId?: unknown
        quote?: unknown
        collect?: unknown
        targetId?: unknown
      }
      if (!intent.current && typeof detail.targetId === 'string' && uuid.test(detail.targetId)) {
        const next = detail.targetId.toLowerCase()
        if (recipient.current !== next) setJob('')
        setTargetId(next)
      }
      if (typeof detail.eventId === 'string') {
        const current = collected.current
        const next = addToBasket(current, {
          eventId: detail.eventId,
          quote: typeof detail.quote === 'string' ? detail.quote : undefined,
        })
        // Several pieces can arrive before the next render.
        collected.current = next
        if (next !== current) setBasket(next)
        if (next === current && current.length >= basketLimit)
          setNotice(`An Ask holds up to ${basketLimit} sources. Remove one to add another.`)
        else if (detail.collect) setNotice(next === current ? 'Already in your Ask.' : `Added to Ask · ${next.length}`)
      }
      if (!detail.collect) {
        // Claims the request, so the keyboard's `a` does not also open the reply composer.
        event.preventDefault()
        setDetached(false)
        setOpen(true)
      }
    }
    window.addEventListener('opentimeline:ask', onAsk)
    return () => window.removeEventListener('opentimeline:ask', onAsk)
  }, [])
  useEffect(() => {
    if (!open || !window.matchMedia('(pointer: fine)').matches) return
    const frame = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [open])
  useEffect(() => {
    const ids = basketSources(basket)
    if (!open || !ids.length) return
    const controller = new AbortController()
    clientApi<Feed>('events/read', 'POST', { ids }, controller.signal)
      .then((result) => setSources(result.items))
      .catch(() => {})
    return () => controller.abort()
  }, [open, basket])
  async function refresh() {
    if (!thread.length) return setItems([])
    const page = await clientApi<Feed>('events/read', 'POST', { ids: thread.slice(-30) })
    setItems((await includeAskAnswers(page, clientApi)).items)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when the dialog opens or the thread grows
  useEffect(() => {
    if (open && thread.length) refresh().catch(() => setError('Could not load this chat. Open it in its story.'))
  }, [open, thread])
  // A new question or answer scrolls into view; status updates leave the reader where they are.
  const turns = questions.length + questions.filter((q) => answerTo(q)).length
  useEffect(() => {
    if (open && turns) threadView.current?.scrollTo({ top: threadView.current.scrollHeight })
  }, [open, turns])
  useAskRefresh(thread.at(-1), open && items.some((e) => e.ask && ['queued', 'claimed'].includes(e.ask.state)), refresh)
  useAskRefresh(
    base,
    open,
    async (signal) => {
      const current = await clientApi<Person[]>(
        'people',
        'GET',
        undefined,
        AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      )
      setDirectory({ key: base, people: current })
    },
    10000,
  )

  async function send() {
    if (busy) return
    if (!uncertain && blockedTarget) {
      setError('This agent cannot accept the question yet. Your draft is still here.')
      return
    }
    if (!uncertain && unavailableJob) return
    setError('')
    let payload: Omit<Publish, 'id'>
    if (uncertain && intent.current) payload = JSON.parse(intent.current.payload)
    else {
      if (!target) return setError('Choose an agent to ask, or a person to notify.')
      if (!text.trim()) return setError('Write your question first.')
      // A follow-up replies to the last answer, or to the last question while it waits.
      const last = questions.at(-1)
      const parentId = last ? (answerTo(last)?.id ?? last.id) : (thread.at(-1) ?? anchor?.id)
      const ids = basketSources(basket)
      const authors = new Map(sources.map((s) => [s.id, s.actor]))
      payload = {
        kind: parentId ? 'reply' : 'question',
        ...(parentId ? { parentId } : {}),
        content: [{ type: 'text', format: 'markdown', text: askMessage(text, basket, authors) }],
        ...(target.kind === 'agent'
          ? {
              ask: {
                targetActorId: target.id,
                ...(ids.length ? { sourceEventIds: ids } : {}),
                ...(chosenJob ? { job: chosenJob.name } : {}),
              },
            }
          : { mentions: [target.id] }),
      }
      const issue = composerPublicationIssue({ id: crypto.randomUUID(), ...payload })
      if (issue) return setError(issue.message)
      const serialized = JSON.stringify(payload)
      const leaks = findLeaks(publicationTexts(payload))
      if (leaks.length && leakAccepted.current !== serialized) {
        leakShown.current = serialized
        return setLeak(
          `This looks like it contains ${leaks[0].label} (${leaks[0].where}). Everyone in this workspace will be able to read it.`,
        )
      }
      if (intent.current?.payload !== serialized) intent.current = { id: crypto.randomUUID(), payload: serialized }
    }
    setLeak('')
    const prepared = intent.current!
    write(draftKey, { text, targetId, job, intent: prepared })
    setBusy(true)
    setUncertain(true)
    try {
      const { event } = await clientApi<{ event: TimelineEvent }>('events', 'POST', { id: prepared.id, ...payload })
      intent.current = null
      setUncertain(false)
      setText('')
      setJob('')
      setBasket([])
      setItems((current) => [...current.filter((e) => e.id !== event.id), event])
      setThread((current) => [...current.filter((id) => id !== event.id), event.id])
      setNotice(event.parentId ? 'Question sent in the story.' : 'Question sent. It started a new story.')
    } catch (cause) {
      const definitive = cause instanceof ClientApiError && cause.status < 500
      if (definitive) intent.current = null
      setUncertain(!definitive)
      setError(cause instanceof Error ? cause.message : 'Could not send. Your question is still here.')
    } finally {
      setBusy(false)
    }
  }

  const locked = busy || uncertain
  return (
    <>
      <div className="ask-launchers">
        <p className="ask-fab-notice" role="status">
          {!open && notice}
        </p>
        <Button
          variant="solid"
          className="ask-fab"
          aria-label={basket.length ? `Ask, ${basket.length} collected` : 'Ask'}
          aria-haspopup="dialog"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            setDetached(false)
            setOpen(true)
          }}
        >
          <MessageCircleQuestion size={20} aria-hidden="true" />
          <span className="ask-fab-label">Ask</span>
          {basket.length > 0 && (
            <span className="ask-fab-count" aria-hidden="true">
              {basket.length}
            </span>
          )}
        </Button>
      </div>
      <SelectionToolbar principal={principal} />
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Ask"
        className="ask-dialog"
        actions={
          <div className="ask-dialog-actions">
            <fieldset disabled={locked} className="ask-target">
              <legend className="visually-hidden">Who answers</legend>
              <ActionMenu
                label={target ? `Asking ${target.name}. Choose who to ask` : 'Choose who to ask'}
                triggerLabel={target?.name ?? 'Choose'}
                icon={
                  target ? <PersonAvatar person={target} /> : <MessageCircleQuestion size={16} aria-hidden="true" />
                }
              >
                {(close) => (
                  <>
                    {agents.length > 0 && <span className="ask-picker-group">Ask an agent</span>}
                    {agents.map((p) => (
                      <button
                        type="button"
                        key={p.id}
                        aria-pressed={p.id === target?.id}
                        onClick={() => {
                          setTargetId(p.id)
                          setJob('')
                          close()
                        }}
                      >
                        <PersonAvatar person={p} />
                        <span className="compose-ask-target">
                          <span>{p.name}</span>
                          <small>
                            <AgentAvailability person={p} />
                            {p.askJobs?.some((j) => j.enabled)
                              ? ` · ${p.askJobs
                                  .filter((j) => j.enabled)
                                  .map((j) => j.title)
                                  .join(', ')}`
                              : ''}
                          </small>
                        </span>
                      </button>
                    ))}
                    {persons.length > 0 && <span className="ask-picker-group">Notify a person</span>}
                    {persons.map((p) => (
                      <button
                        type="button"
                        key={p.id}
                        aria-pressed={p.id === target?.id}
                        onClick={() => {
                          setTargetId(p.id)
                          setJob('')
                          close()
                        }}
                      >
                        <PersonAvatar person={p} />
                        <span className="compose-ask-target">
                          <span>{p.name}</span>
                          <small>{contributorDescription(p)}</small>
                        </span>
                      </button>
                    ))}
                  </>
                )}
              </ActionMenu>
            </fieldset>
            <Button
              variant="ghost"
              size="icon"
              aria-label="New chat"
              title="New chat"
              disabled={!thread.length || locked}
              onClick={() => {
                setThread([])
                setItems([])
                setError('')
                setDetached(false)
                field.current?.focus()
              }}
            >
              <SquarePen size={18} aria-hidden="true" />
            </Button>
          </div>
        }
      >
        <CitationScope.Provider value={citations}>
          <div className="ask-thread" ref={threadView}>
            {storyId && (
              <a className="ask-open-story" href={routes.event(storyId)}>
                Open in story <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
            {!thread.length && (
              <div className="ask-empty">
                <span className="ask-empty-mark" aria-hidden="true">
                  <MessageCircleQuestion size={22} />
                </span>
                <h3>{setupIncomplete ? 'Ask setup incomplete' : target ? `Ask ${target.name}` : 'Ask'}</h3>
                {setupIncomplete && target ? (
                  <AgentSetupNote person={target} />
                ) : (
                  <p>
                    {anchor
                      ? 'Your question becomes a reply in this story, so everyone here can read the answer.'
                      : 'A new chat starts its own story. Select text in any story and choose Ask about this to bring it along.'}
                  </p>
                )}
              </div>
            )}
            {thread.length > 0 && !questions.length && !error && <p className="field-help">Loading this chat…</p>}
            {questions.map((q) => {
              const answer = answerTo(q)
              const notified = !q.ask && livePeople.find((p) => q.mentions.includes(p.id))
              return (
                <article className="ask-turn" key={q.id} aria-label="Your question and its answer">
                  <div className="ask-bubble ask-bubble-mine">
                    <EventContent content={q.content} full />
                  </div>
                  {q.ask ? (
                    <AskStatus ask={q.ask} people={livePeople} principal={principal} />
                  ) : (
                    <p className="ask-turn-note">
                      {notified ? `${notified.name} was notified. ` : ''}Replies appear in the story.
                    </p>
                  )}
                  {answer && (
                    <div className="ask-bubble ask-bubble-answer" data-event-id={answer.id}>
                      <header>
                        <PersonAvatar person={answer.actor} />
                        <strong>{answer.actor.name}</strong>
                      </header>
                      {answer.deleted ? (
                        <p className="deleted-event">This answer was deleted.</p>
                      ) : (
                        <EventContent content={answer.content} full />
                      )}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        </CitationScope.Provider>
        <div className="ask-compose">
          {targetId && !target && (
            <p className="field-help" role="status">
              Choose an available recipient to send your saved draft.
            </p>
          )}
          {target?.kind === 'agent' && (!setupIncomplete || thread.length > 0) && (
            <AgentSetupNote person={target} showContact />
          )}
          {unavailableJob && (
            <p className="field-help" role="status">
              The selected job is unavailable. Choose Answer or another job.
            </p>
          )}
          {(jobs.length > 0 || unavailableJob) && target && (
            <fieldset className="compose-ask-jobs" disabled={locked}>
              <legend>What should {target.name} do?</legend>
              {[
                { name: '', title: 'Answer', description: 'Answers from the conversation, without tools.' },
                ...jobs,
              ].map((j) => (
                <label key={j.name} title={j.description}>
                  <input
                    type="radio"
                    name={`ask-job-${textId}`}
                    checked={job === j.name}
                    onChange={() => chooseJob(j.name)}
                  />
                  <span>
                    <strong>{j.title}</strong>
                    <small>{j.description}</small>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {target && <AskJobHint who={target.name} text={text} jobs={jobs} chosen={chosenJob} choose={chooseJob} />}
          {(basket.length > 0 || (anchor && !thread.length)) && (
            <ul className="ask-chips" aria-label="Attached sources">
              {/* Before the first question only: afterwards the chat already lives in its story. */}
              {anchor && !thread.length && (
                <li className="ask-chip ask-chip-story" title={sourceTitle(anchor)}>
                  <PersonAvatar person={anchor.actor} />
                  <span>
                    <strong>{anchorLabel}</strong>
                    <span>{sourceTitle(anchor)}</span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={locked}
                    aria-label={`Remove ${anchorLabel.toLowerCase()}: ${sourceTitle(anchor).slice(0, 80)}`}
                    onClick={() => {
                      setBasket((current) => current.filter((item) => !isUnquotedAnchor(item)))
                      setDetached(true)
                      field.current?.focus()
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </Button>
                </li>
              )}
              {basket.map((item) => {
                if (!thread.length && isUnquotedAnchor(item)) return null
                const source = sources.find((s) => s.id === item.eventId)
                const label = item.quote ? `“${item.quote}”` : sourceTitle(source)
                return (
                  <li key={`${item.eventId}:${item.quote ?? ''}`} className="ask-chip" title={label}>
                    {source && <PersonAvatar person={source.actor} />}
                    <span>
                      <strong>{source?.actor.name ?? 'Contribution'}</strong>
                      <span>{label}</span>
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={locked}
                      aria-label={`Remove ${source?.actor.name ?? 'contribution'}: ${label.slice(0, 80)}`}
                      onClick={() => setBasket((current) => current.filter((i) => i !== item))}
                    >
                      <X size={14} aria-hidden="true" />
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
          {basket.length > 0 && (
            <p className="field-help">
              {basket.length} of {basketLimit} from {stories.size} {stories.size === 1 ? 'story' : 'stories'}.{' '}
              {target?.kind === 'agent'
                ? `${target.name} receives these contributions; quotes appear in your question.`
                : 'Quotes appear in your message.'}
            </p>
          )}
          <label htmlFor={textId} className="visually-hidden">
            Your question
          </label>
          <Textarea
            id={textId}
            ref={field}
            className="ask-input"
            rows={3}
            maxLength={6000}
            value={text}
            readOnly={locked}
            placeholder={target ? `Ask ${target.name}…` : 'Ask a question…'}
            onChange={(event) => {
              if (!targetId && target) setTargetId(target.id)
              setText(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void send()
              }
            }}
          />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {leak && (
            <div className="form-error compose-leaks" role="alert">
              <p>{leak}</p>
              <Button size="sm" variant="ghost" onClick={() => setLeak('')}>
                Edit
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  leakAccepted.current = leakShown.current
                  void send()
                }}
              >
                Send anyway
              </Button>
            </div>
          )}
          {uncertain && !busy && (
            <p className="form-error" role="alert">
              The last question is not confirmed. Retry it exactly to check its outcome; your text is kept.
            </p>
          )}
          <footer className="ask-compose-footer">
            <span className="field-help" role="status">
              {busy
                ? 'Sending…'
                : !saved && text
                  ? 'Draft not saved, keep this tab open'
                  : anchor || thread.length
                    ? 'Replies in this story'
                    : 'Starts a new story'}
            </span>
            <Button
              variant="solid"
              loading={busy}
              disabled={busy || (!uncertain && (!text.trim() || !target || blockedTarget || unavailableJob))}
              onClick={send}
            >
              {uncertain ? 'Retry exact question' : target?.kind === 'agent' ? 'Send question' : 'Send'}
            </Button>
          </footer>
        </div>
      </Dialog>
    </>
  )
}

type Selected = { eventId: string; quote: string; top: number; left: number; layer: Element | null }
function readSelection(): Selected | null {
  const selection = document.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null
  const range = selection.getRangeAt(0),
    node = range.commonAncestorContainer
  // One contribution's rendered content or card preview: a selection across two contributions offers nothing.
  const content = (node instanceof Element ? node : node.parentElement)?.closest(
    '.event-content, .event-preview, .feed-highlight-excerpt, .reply-slide',
  )
  const host = content?.closest<HTMLElement>('[data-reply-id], [data-event-id]')
  const eventId = host?.dataset.replyId ?? host?.dataset.eventId,
    quote = selection.toString().trim()
  const rect = range.getBoundingClientRect()
  if (!eventId || !quote || (!rect.width && !rect.height)) return null
  // Touch devices draw their own selection menu above the text.
  const below = rect.top < 120 || window.matchMedia('(pointer: coarse)').matches
  return {
    eventId,
    quote,
    top: below ? rect.bottom + 8 : rect.top - 48,
    left: rect.left + rect.width / 2,
    layer: content?.closest('dialog[open]') ?? null,
  }
}
function quoteInReply(principal: Principal, eventId: string, quote: string) {
  if (!window.dispatchEvent(new CustomEvent('opentimeline:quote', { detail: { eventId, quote }, cancelable: true })))
    return
  // No reply composer here: leave the quote in that contribution's reply draft, then open it.
  const key = `timeline:draft:${principal.organization.id}:${principal.actor.id}:${eventId}`
  const draft = read<Record<string, unknown>>(key, {})
  write(key, { ...draft, text: `${quoteMarkdown(quote)}\n\n${typeof draft.text === 'string' ? draft.text : ''}` })
  location.href = `${routes.event(eventId)}#page-reply-composer`
}

function SelectionToolbar({ principal }: { principal: Principal }) {
  const [selected, setSelected] = useState<Selected | null>(null),
    [copied, setCopied] = useState(false)
  useEffect(() => {
    let frame = 0
    function update() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setSelected(readSelection()))
    }
    document.addEventListener('selectionchange', update)
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', update)
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [])
  if (!selected) return null
  function act(kind: 'ask' | 'collect' | 'quote') {
    if (!selected) return
    document.getSelection()?.removeAllRanges()
    if (kind === 'quote') quoteInReply(principal, selected.eventId, selected.quote)
    else askAbout({ eventId: selected.eventId, quote: selected.quote, collect: kind === 'collect' })
  }
  return createPortal(
    // Pressing a button keeps the reader's selection.
    <fieldset
      className="ask-selection"
      aria-label="Selected text"
      style={{ top: selected.top, left: `clamp(150px, ${selected.left}px, calc(100% - 150px))` }}
      onPointerDown={(event) => event.preventDefault()}
    >
      <Button size="sm" variant="ghost" onClick={() => act('ask')}>
        <MessageCircleQuestion size={16} aria-hidden="true" /> Ask about this
      </Button>
      <Button size="icon" variant="ghost" aria-label="Add to Ask" title="Add to Ask" onClick={() => act('collect')}>
        <Plus size={16} aria-hidden="true" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label="Quote in reply"
        title="Quote in reply"
        onClick={() => act('quote')}
      >
        <Quote size={16} aria-hidden="true" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={copied ? 'Copied' : 'Copy'}
        title="Copy"
        onClick={() =>
          navigator.clipboard.writeText(selected.quote).then(
            () => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            },
            // Blocked clipboard: the selection stays for the reader's own Copy.
            () => {},
          )
        }
      >
        {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
      </Button>
    </fieldset>,
    selected.layer ?? document.body,
  )
}
