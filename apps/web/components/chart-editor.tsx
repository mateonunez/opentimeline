'use client'
import type { ChartBlock } from '@opentimeline/events'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { chartFromTable } from '@/lib/chart-table'
import type { ToolDrafts } from '@/lib/compose-tools'
import { EventChart } from './event-chart'

export function ChartEditor({
  onAdd,
  onCancel,
  editing = false,
  draft: fields,
  onChange,
}: {
  onAdd: (chart: ChartBlock) => void
  onCancel: () => void
  editing?: boolean
  draft: ToolDrafts['chart']
  onChange: (draft: ToolDrafts['chart']) => void
}) {
  const kind = fields.kind
  const [preview, setPreview] = useState<ChartBlock | null>(null)
  const [error, setError] = useState('')
  const update = (key: keyof typeof fields, value: string) => {
    onChange({ ...fields, [key]: value })
    setPreview(null)
    setError('')
  }
  function read(add: boolean) {
    const result = chartFromTable({ ...fields, kind })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError('')
    if (add) onAdd(result.chart)
    else setPreview(result.chart)
  }
  return (
    <div className="compose-tool-fields">
      <label>
        Chart type
        <NativeSelect
          value={kind}
          onChange={(e) => {
            onChange({ ...fields, kind: e.target.value as ChartBlock['chart'] })
            setPreview(null)
          }}
        >
          <option value="line">Line · change over time</option>
          <option value="bar">Bars · compare categories</option>
          <option value="hbar">Horizontal bars · long labels</option>
          <option value="stacked">Stacked bars · composition</option>
          <option value="stat">Statistics · key values</option>
        </NativeSelect>
      </label>
      <label>
        Chart title
        <Input
          value={fields.title}
          onChange={(e) => update('title', e.target.value)}
          maxLength={160}
          placeholder="What changed?"
        />
      </label>
      <label>
        Summary
        <Input
          value={fields.summary}
          onChange={(e) => update('summary', e.target.value)}
          maxLength={500}
          placeholder="Explain what the reader should notice"
        />
      </label>
      <label>
        Data · paste from a spreadsheet
        <Textarea
          value={fields.table}
          onChange={(e) => update('table', e.target.value)}
          maxLength={24000}
          placeholder={'Day\tBuilds\tPassed\nMon\t12\t10\nTue\t14\t13\nWed\t16\t16'}
          rows={5}
          spellCheck={false}
        />
        <span>
          First row: column names. First column: labels. Up to 4 series and 60 rows. Decimal point for numbers; blank
          means not measured.
        </span>
      </label>
      <label>
        Source
        <Input
          value={fields.source}
          onChange={(e) => update('source', e.target.value)}
          maxLength={160}
          placeholder="Where these numbers came from"
        />
      </label>
      <details className="compose-options">
        <summary>Units, source link & caveats</summary>
        <label>
          Unit · optional
          <Input
            value={fields.unit}
            onChange={(e) => update('unit', e.target.value)}
            maxLength={24}
            placeholder="EUR, ms, players…"
          />
        </label>
        <label>
          Source URL · optional
          <Input
            type="url"
            value={fields.sourceUrl}
            onChange={(e) => update('sourceUrl', e.target.value)}
            maxLength={2048}
            placeholder="https://…"
          />
        </label>
        <label>
          Caveat · optional
          <Input
            value={fields.caveat}
            onChange={(e) => update('caveat', e.target.value)}
            maxLength={500}
            placeholder="Sample size, missing dates, illustrative data…"
          />
        </label>
      </details>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {preview && <EventChart block={preview} />}
      <div className="chart-editor-actions">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Back to post
        </Button>
        <Button variant="outline" size="sm" onClick={() => read(false)}>
          Preview chart
        </Button>
        <Button variant="solid" size="sm" onClick={() => read(true)}>
          {editing ? 'Save chart' : 'Add chart'}
        </Button>
      </div>
    </div>
  )
}
