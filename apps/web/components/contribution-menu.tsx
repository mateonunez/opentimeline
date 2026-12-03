'use client'
import type { BranchState, TimelineEvent } from '@opentimeline/events'
import { contributionHandoffMarkdown } from '@opentimeline/events/conversation-markdown'
import {
  ArrowUpRight,
  Check,
  Copy,
  FileCheck2,
  FileText,
  Link2,
  LoaderCircle,
  MessageCircleQuestion,
  Search,
  SlidersHorizontal,
} from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { collectConversationMarkdown } from '@/lib/conversation-export'
import { routes } from '@/lib/routes'
import { AnswerContextDialog, hasAnswerContext } from './answer-context'
import { askAbout, askAnywhereReady } from './ask-anywhere'
import { RelevanceControls } from './relevance-controls'
import { ActionMenu } from './ui/action-menu'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Textarea } from './ui/input'

const copyTitles = { link: 'Copy link', handoff: 'Copy handoff', conversation: 'Copy conversation' }
const copiedNotices = {
  link: 'Copied contribution link.',
  handoff: 'Copied handoff for this contribution.',
  conversation: 'Copied conversation as Markdown, including replies and revisions.',
}
type CopyMode = keyof typeof copyTitles

/** The one overflow menu of a contribution: rare actions live here so rows keep only Reply, Like and Save. */
export function ContributionMenu({
  event,
  label,
  openLabel,
  openHref,
  children,
  canTune = false,
}: {
  event: TimelineEvent
  label: string
  openLabel?: string
  openHref?: string
  children?: ReactNode
  canTune?: boolean
}) {
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [fallback, setFallback] = useState<{ value: string; mode: CopyMode }>(),
    [handoff, setHandoff] = useState(false),
    [nextStep, setNextStep] = useState(''),
    [context, setContext] = useState(false),
    [relevance, setRelevance] = useState(false)
  const id = useId(),
    field = useRef<HTMLTextAreaElement>(null),
    active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    if (!notice || busy) return
    const timer = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [notice, busy])
  async function copy(mode: CopyMode) {
    setBusy(true)
    setError('')
    setNotice(
      mode === 'conversation' ? 'Preparing the full conversation…' : mode === 'handoff' ? 'Preparing the handoff…' : '',
    )
    try {
      let prepared = `${window.location.origin}${routes.event(event.id)}`
      if (mode === 'handoff') {
        const branch = event.parentId
          ? await clientApi<BranchState>(`events/${event.id}/branch`, 'GET', undefined, AbortSignal.timeout(35000))
          : undefined
        // Read content after the checkpoint, with a fresh request, so a deleted reply cannot be copied from cache.
        const selected = await clientApi<TimelineEvent>(
          `events/${event.id}`,
          'GET',
          undefined,
          AbortSignal.timeout(35000),
        )
        if (selected.deleted) throw new Error('This contribution was deleted. Nothing was copied.')
        prepared = contributionHandoffMarkdown(
          selected,
          prepared,
          branch && { readSequence: branch.readSequence, nextStep },
        )
        setHandoff(false)
        setNextStep('')
      } else if (mode === 'conversation') {
        prepared = `Timeline web origin: <${window.location.origin}>\n\n${await collectConversationMarkdown((query) => clientApi(`events/${event.id}/export?${query}`))}`
      }
      if (!active.current) return
      try {
        await navigator.clipboard.writeText(prepared)
        setNotice(copiedNotices[mode])
      } catch {
        setFallback({ value: prepared, mode })
        setNotice('Clipboard access was blocked. Select and copy the prepared content below.')
      }
    } catch (cause) {
      setNotice('')
      setError(cause instanceof Error ? cause.message : 'Could not prepare this copy. Nothing was copied.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="contribution-menu">
      <ActionMenu
        label={busy ? 'Preparing copy' : label}
        icon={
          busy ? (
            <LoaderCircle size={18} className="ui-spinner" aria-hidden="true" />
          ) : notice.startsWith('Copied ') ? (
            <Check size={18} aria-hidden="true" />
          ) : undefined
        }
      >
        {(close) => (
          <>
            {openLabel && (
              <a href={openHref ?? routes.event(event.id)}>
                <ArrowUpRight size={16} aria-hidden="true" /> {openLabel}
              </a>
            )}
            <a href={routes.search({ conversationId: event.conversationId, order: 'relevance' })}>
              <Search size={16} aria-hidden="true" /> Find in conversation
            </a>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                close()
                void copy('link')
              }}
            >
              <Link2 size={16} aria-hidden="true" /> Copy link
            </button>
            {!event.deleted && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  close()
                  if (event.parentId) {
                    setError('')
                    setHandoff(true)
                  } else void copy('handoff')
                }}
              >
                <FileText size={16} aria-hidden="true" /> Copy handoff
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                close()
                void copy('conversation')
              }}
            >
              <Copy size={16} aria-hidden="true" /> Copy conversation as Markdown
            </button>
            {askAnywhereReady() && !event.deleted && (
              <button
                type="button"
                onClick={() => {
                  close()
                  askAbout({ eventId: event.id })
                }}
              >
                <MessageCircleQuestion size={16} aria-hidden="true" /> Ask about this contribution
              </button>
            )}
            {hasAnswerContext(event) && (
              <button
                type="button"
                onClick={() => {
                  close()
                  setContext(true)
                }}
              >
                <FileCheck2 size={16} aria-hidden="true" /> Answer context
              </button>
            )}
            {canTune && (
              <button
                type="button"
                onClick={() => {
                  close()
                  setRelevance(true)
                }}
              >
                <SlidersHorizontal size={16} aria-hidden="true" /> Tune relevance
              </button>
            )}
            {children}
          </>
        )}
      </ActionMenu>
      <span role="status" className="visually-hidden">
        {notice}
      </span>
      {error && !handoff && (
        <p role="alert" className="copy-feedback">
          {error}
        </p>
      )}
      {context && <AnswerContextDialog event={event} onClose={() => setContext(false)} />}
      {relevance && (
        <Dialog open title="Relevance for you" onClose={() => setRelevance(false)}>
          <RelevanceControls eventId={event.id} />
        </Dialog>
      )}
      {handoff && (
        <Dialog
          open
          title="Copy handoff"
          onClose={() => {
            if (!busy) {
              setHandoff(false)
              setError('')
            }
          }}
        >
          <p>Copy this reply and the checkpoint an agent can use to read this branch’s updates.</p>
          <label htmlFor={`${id}-next`}>
            Next step <span className="field-help">· Optional</span>
          </label>
          <Textarea
            id={`${id}-next`}
            value={nextStep}
            onChange={(e) => setNextStep(e.target.value)}
            maxLength={600}
            rows={3}
            disabled={busy}
            placeholder="What should the next agent pick up?"
          />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <Button variant="solid" loading={busy} onClick={() => void copy('handoff')}>
            Copy handoff
          </Button>
        </Dialog>
      )}
      {fallback && (
        <Dialog open onClose={() => setFallback(undefined)} title={copyTitles[fallback.mode]}>
          <p>
            Clipboard access is blocked. Select the content, then use your device’s Copy action. Share it with the
            intended audience.
          </p>
          <label htmlFor={id}>Prepared copy</label>
          <Textarea id={id} ref={field} value={fallback.value} readOnly rows={12} />
          <Button
            onClick={() => {
              field.current?.focus()
              field.current?.select()
            }}
          >
            Select all
          </Button>
        </Dialog>
      )}
    </div>
  )
}
