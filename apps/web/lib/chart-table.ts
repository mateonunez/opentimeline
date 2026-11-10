import { Chart, type ChartBlock, chartIssue } from '@opentimeline/events'
import { Value } from '@sinclair/typebox/value'

/** Spreadsheet clipboard format: tab-separated headers, then one row per label. */
export function chartFromTable(fields: {
  kind?: ChartBlock['chart']
  title: string
  summary: string
  unit: string
  source: string
  sourceUrl: string
  caveat: string
  table: string
}): { ok: true; chart: ChartBlock } | { ok: false; error: string } {
  if (fields.table.length > 24000) return { ok: false, error: 'Keep the table within 24 KB.' }
  const rows = fields.table
    .split(/\r?\n/)
    .filter((row) => row.trim().length > 0)
    .map((row) => row.split('\t').map((cell) => cell.trim()))
  const headers = rows.shift() ?? []
  if (
    headers.length < 2 ||
    headers.length > 5 ||
    rows.length < 2 ||
    rows.length > 60 ||
    rows.some((row) => row.length !== headers.length)
  )
    return {
      ok: false,
      error:
        'Paste a tab-separated table: a header row, 2–60 data rows, labels in the first column and 1–4 series after it.',
    }
  const chart: ChartBlock = {
    type: 'chart',
    chart: fields.kind ?? 'line',
    title: fields.title.trim(),
    summary: fields.summary.trim(),
    ...(fields.unit.trim() ? { unit: fields.unit.trim() } : {}),
    labels: rows.map((row) => row[0]),
    series: headers.slice(1).map((name, i) => ({
      name,
      values: rows.map((row) =>
        row[i + 1] === ''
          ? null
          : /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(row[i + 1])
            ? Number(row[i + 1])
            : Number.NaN,
      ),
    })),
    source: { label: fields.source.trim(), ...(fields.sourceUrl.trim() ? { url: fields.sourceUrl.trim() } : {}) },
    ...(fields.caveat.trim() ? { caveat: fields.caveat.trim() } : {}),
  }
  if (!Value.Check(Chart, chart))
    return {
      ok: false,
      error:
        'Add a title, summary and source. Use unique row labels and numbers with a decimal point; leave missing values blank.',
    }
  const error = chartIssue(chart)
  return error ? { ok: false, error } : { ok: true, chart }
}
