'use client'

import type { GitHubPullPreview, Publish, TableBlock, TimelineEvent } from '@opentimeline/events'
import { useLayoutEffect, useRef, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { timelineDate } from '@/lib/date'
import { routes } from '@/lib/routes'
import { EventContent } from './event-content'
import { Button } from './ui/button'

function observedFields(table?: TableBlock) {
  const fields = new Map<string, string[]>(table ? [['Title', [table.title]]] : [])
  for (const [label, value] of table?.rows ?? []) {
    const key = String(label)
    fields.set(key, [...(fields.get(key) ?? []), String(value)])
  }
  return fields
}

export function GitHubPullSource({
  url,
  attach,
  onSavingChange,
}: {
  url: string
  attach?: (event: TimelineEvent) => void
  onSavingChange?: (saving: boolean) => void
}) {
  const [preview, setPreview] = useState<GitHubPullPreview>()
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null)
  const [error, setError] = useState('')
  const intent = useRef<string | null>(null)
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const previous = preview?.previous
  const blocked = previous?.deleted || previous?.space
  const unchanged = Boolean(preview?.unchanged)
  const before = observedFields(previous?.content.find((block) => block.type === 'table'))
  const after = observedFields(preview?.snapshot.table)
  const changes =
    previous && !unchanged
      ? [...new Set([...before.keys(), ...after.keys()])].filter(
          (key) => JSON.stringify(before.get(key)) !== JSON.stringify(after.get(key)),
        )
      : []

  async function load() {
    setBusy('preview')
    setError('')
    try {
      setPreview(await clientApi<GitHubPullPreview>('sources/github-preview', 'POST', { url }))
      intent.current = null
    } catch (cause) {
      setPreview(undefined)
      setError(cause instanceof Error ? cause.message : 'GitHub could not provide this source.')
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    if (!preview || blocked || busy) return
    if (previous && unchanged) {
      attach?.(previous)
      return
    }
    setBusy('save')
    onSavingChange?.(true)
    setError('')
    try {
      const { origin, table, links } = preview.snapshot
      intent.current ??= crypto.randomUUID()
      const payload: Publish = {
        id: intent.current,
        kind: 'post',
        origin,
        content: [table, ...links],
        presentation: { title: table.title, previewBlock: 0 },
        ...(previous && { supersedesId: previous.id }),
      }
      const { event } = await clientApi<{ event: TimelineEvent }>('events', 'POST', payload)
      if (!active.current) return
      if (attach) attach(event)
      else location.assign(routes.event(event.id))
    } catch (cause) {
      if (active.current)
        setError(cause instanceof Error ? cause.message : 'Could not save this source. Retry the same preview.')
    } finally {
      if (active.current) {
        onSavingChange?.(false)
        setBusy(null)
      }
    }
  }

  return (
    <section className="compose-tool-fields" aria-label="GitHub pull request evidence">
      <div className="compose-tool-actions">
        <Button
          variant={attach && !preview ? 'solid' : 'outline'}
          loading={busy === 'preview'}
          disabled={busy !== null}
          onClick={() => void load()}
        >
          {preview || !attach ? 'Check for GitHub updates' : 'Preview GitHub pull request'}
        </Button>
      </div>
      {preview && (
        <>
          <p className="field-help" role="status">
            {unchanged ? 'This version is already saved. Checked ' : 'Captured '}
            <time dateTime={preview.snapshot.origin.capturedAt}>
              {timelineDate(preview.snapshot.origin.capturedAt, 'full', 'UTC')}
            </time>
            .
          </p>
          {previous && !unchanged && !blocked && (
            <div className="field-help">
              <a href={routes.event(previous.id)}>Earlier snapshot</a>
              {changes.length ? (
                <ul>
                  {changes.map((key) => (
                    <li key={key}>
                      {key}: {before.get(key)?.join(', ') ?? 'Unlisted'} → {after.get(key)?.join(', ') ?? 'Unlisted'}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>The check links changed.</p>
              )}
            </div>
          )}
          {blocked ? (
            <p className="field-help" role="status">
              {previous?.deleted ? 'The earlier source was deleted.' : 'The earlier source belongs to a Space.'}
            </p>
          ) : (
            (!unchanged || attach) && (
              <div className="compose-tool-actions">
                {!unchanged && <p className="field-help">The source will be visible across this workspace.</p>}
                <Button variant="solid" loading={busy === 'save'} disabled={busy !== null} onClick={() => void save()}>
                  {unchanged
                    ? 'Attach saved source'
                    : attach
                      ? 'Save source and attach link'
                      : 'Save new source revision'}
                </Button>
              </div>
            )
          )}
          <EventContent content={[preview.snapshot.table]} full />
          <ul className="github-source-links" aria-label="GitHub evidence links">
            {preview.snapshot.links.map((link) => (
              <li key={`${link.url}-${link.title ?? ''}`}>
                <a href={link.url} target="_blank" rel="noopener noreferrer">
                  {link.title}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
