'use client'
import type { TableBlock } from '@opentimeline/events'
import { Table, tableIssue } from '@opentimeline/events'
import { Value } from '@sinclair/typebox/value'
import { useState } from 'react'
import { type ToolDrafts, tableDraft } from '@/lib/compose-tools'
import { Button } from './ui/button'
import { Input, Textarea } from './ui/input'
export function TableEditor({
  onAdd,
  onCancel,
  editing = false,
  draft,
  onChange,
  original,
}: {
  onAdd: (table: TableBlock) => void
  onCancel: () => void
  editing?: boolean
  original?: TableBlock
  draft: ToolDrafts['table']
  onChange: (draft: ToolDrafts['table']) => void
}) {
  const { title, source, sourceUrl, data } = draft
  const [error, setError] = useState('')
  return (
    <div className="compose-tool-fields">
      <label>
        Table title
        <Input value={title} onChange={(e) => onChange({ ...draft, title: e.target.value })} maxLength={160} />
      </label>
      <label>
        Source
        <Input value={source} onChange={(e) => onChange({ ...draft, source: e.target.value })} maxLength={160} />
      </label>
      <label>
        Data · paste from a spreadsheet
        <Textarea
          rows={6}
          maxLength={24000}
          value={data}
          onChange={(e) => onChange({ ...draft, data: e.target.value })}
          placeholder={'Service\tObservation\nCheckout\tAwaiting verification'}
        />
        <span>
          Tab-separated, first row is column names. Up to 12 columns and 100 rows. Empty cells are missing measurements;
          text stays exactly as supplied.
        </span>
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <Button variant="ghost" onClick={onCancel}>
          Back to post
        </Button>
        <Button
          variant="solid"
          onClick={() => {
            const rows = data
              .replace(/(?:\r?\n)+$/, '')
              .split(/\r?\n/)
              .map((row) => row.split('\t'))
            const table: TableBlock = {
              type: 'table',
              title: title.trim(),
              source: { label: source.trim(), ...(sourceUrl.trim() ? { url: sourceUrl.trim() } : {}) },
              columns: rows.shift() ?? [],
              rows: rows.map((row) => row.map((v) => (v === '' ? null : v))),
            }
            if (!Value.Check(Table, table)) {
              setError('Add a title and source, with distinct column names and at most 100 rows.')
              return
            }
            if (original && tableDraft(original).data === data) table.rows = original.rows
            const issue = tableIssue(table)
            if (issue) {
              setError(issue)
              return
            }
            onAdd(table)
          }}
        >
          {editing ? 'Save table' : 'Add table'}
        </Button>
      </div>
    </div>
  )
}
