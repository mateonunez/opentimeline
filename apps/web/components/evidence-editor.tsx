'use client'
import { Evidence, type EvidenceBlock, evidenceIssue } from '@opentimeline/events'
import { Value } from '@sinclair/typebox/value'
import { useState } from 'react'
import type { ToolDrafts } from '@/lib/compose-tools'
import { Button } from './ui/button'
import { Input, Textarea } from './ui/input'
export function EvidenceEditor({
  draft,
  onChange,
  onAdd,
  onCancel,
  editing = false,
}: {
  draft: ToolDrafts['evidence']
  onChange: (value: ToolDrafts['evidence']) => void
  onAdd: (block: EvidenceBlock) => void
  onCancel: () => void
  editing?: boolean
}) {
  const [error, setError] = useState('')
  return (
    <div className="compose-tool-fields">
      <p className="field-help">
        Attach a dated copy of the evidence. Readers and agents receive the same source material.
      </p>
      <label>
        Evidence title
        <Input
          value={draft.title}
          maxLength={160}
          onChange={(e) => onChange({ ...draft, title: e.target.value })}
          placeholder="What supports this finding?"
        />
      </label>
      <label>
        Captured evidence
        <Textarea
          rows={8}
          value={draft.text}
          maxLength={16000}
          onChange={(e) => onChange({ ...draft, text: e.target.value })}
          placeholder="Markdown, queries, observations and caveats…"
        />
        <span className="field-help">
          Markdown supported. Queries and prompts are shared as evidence; nothing executes.
        </span>
      </label>
      <div className="compose-field-pair">
        <label>
          Source name
          <Input
            value={draft.source}
            maxLength={160}
            onChange={(e) => onChange({ ...draft, source: e.target.value })}
            placeholder="Metrics · Checkout"
          />
        </label>
        <label>
          Source link
          <Input
            type="url"
            value={draft.url}
            maxLength={2048}
            onChange={(e) => onChange({ ...draft, url: e.target.value })}
            placeholder="https://…"
          />
        </label>
      </div>
      <label>
        Captured at · UTC
        <Input
          type="datetime-local"
          value={draft.capturedAt.slice(0, 16)}
          onChange={(e) => onChange({ ...draft, capturedAt: e.target.value ? `${e.target.value}:00.000Z` : '' })}
        />
        <span className="field-help">Use the time you captured the source, which may be earlier than today.</span>
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="compose-tool-actions">
        <Button variant="ghost" onClick={onCancel}>
          Back to post
        </Button>
        <Button
          variant="solid"
          onClick={() => {
            const block: EvidenceBlock = {
              type: 'evidence',
              title: draft.title.trim(),
              text: draft.text,
              format: 'markdown',
              source: {
                label: draft.source.trim(),
                url: draft.url.trim(),
                capturedAt: draft.capturedAt,
                ...(draft.updatedAt ? { updatedAt: draft.updatedAt } : {}),
              },
            }
            const issue = Value.Check(Evidence, block)
              ? evidenceIssue(block)
              : 'Add a title, evidence, source link and capture time.'
            if (issue) {
              setError(issue)
              return
            }
            onAdd(block)
          }}
        >
          {editing ? 'Save evidence' : 'Attach evidence'}
        </Button>
      </div>
    </div>
  )
}
