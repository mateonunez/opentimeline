'use client'
import type { TimelineEvent } from '@opentimeline/events'
import {
  ArrowUpRight,
  Check,
  Copy,
  FileCheck2,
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

/** The one overflow menu of a contribution: rare actions live here so rows keep only Reply, Like and Save. */
export function ContributionMenu({
  event,
  label,
  openLabel,
  children,
  canTune = false,
}: {
  event: TimelineEvent
  label: string
  openLabel?: string
  children?: ReactNode
  canTune?: boolean
}) {
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [fallback, setFallback] = useState(''),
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
  async function copy(linkOnly = false) {
    setBusy(true)
    setError('')
    if (!linkOnly) setNotice('Preparing the full conversation…')
    try {
      const markdown = linkOnly
        ? `${window.location.origin}${routes.event(event.id)}`
        : `Timeline web origin: <${window.location.origin}>\n\n${await collectConversationMarkdown((query) => clientApi(`events/${event.id}/export?${query}`))}`
      if (!active.current) return
      try {
        await navigator.clipboard.writeText(markdown)
        setNotice(
          linkOnly ? 'Conversation link copied.' : 'Conversation copied as Markdown, including replies and revisions.',
        )
      } catch {
        setFallback(markdown)
        setNotice('Clipboard access was blocked. Select and copy the prepared content below.')
      }
    } catch (cause) {
      setNotice('')
      setError(cause instanceof Error ? cause.message : 'Could not export this conversation. Nothing was copied.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="contribution-menu">
      <ActionMenu
        label={busy ? 'Preparing conversation copy' : label}
        icon={
          busy ? (
            <LoaderCircle size={18} className="ui-spinner" aria-hidden="true" />
          ) : notice.startsWith('Conversation') ? (
            <Check size={18} aria-hidden="true" />
          ) : undefined
        }
      >
        {(close) => (
          <>
            {openLabel && (
              <a href={routes.event(event.id)}>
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
                void copy(true)
              }}
            >
              <Link2 size={16} aria-hidden="true" /> Copy link
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                close()
                void copy()
              }}
            >
              <Copy size={16} aria-hidden="true" /> Copy as Markdown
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
      {error && (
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
      {fallback && (
        <Dialog open onClose={() => setFallback('')} title="Copy conversation">
          <p>
            Clipboard access is blocked. Select the content, then use your device’s Copy action. It contains
            organization-visible content; share it with an appropriate audience.
          </p>
          <label htmlFor={id}>Prepared copy</label>
          <Textarea id={id} ref={field} value={fallback} readOnly rows={12} />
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
