import {
  type ChartBlock,
  type ContentBlock,
  type EvidenceBlock,
  type Person,
  type TableBlock,
  timecode,
} from '@opentimeline/events'

export const emptyTools = () => ({
  chart: {
    kind: 'line' as ChartBlock['chart'],
    title: '',
    summary: '',
    unit: '',
    source: '',
    sourceUrl: '',
    caveat: '',
    table: '',
  },
  table: { title: '', source: '', sourceUrl: '', data: '' },
  evidence: { title: '', text: '', source: '', url: '', capturedAt: '', updatedAt: '' },
  link: { url: '', title: '' },
  embed: { url: '', title: '' },
})
export type ToolDrafts = ReturnType<typeof emptyTools>
export type ComposeTool = keyof ToolDrafts
export function restoreTools(value: unknown): ToolDrafts {
  const defaults = emptyTools()
  if (!value || typeof value !== 'object') return defaults
  for (const name of Object.keys(defaults) as ComposeTool[]) {
    const saved = (value as Record<string, unknown>)[name]
    if (!saved || typeof saved !== 'object') continue
    for (const key of Object.keys(defaults[name])) {
      const field = (saved as Record<string, unknown>)[key]
      const limit =
        key === 'table' || key === 'data'
          ? 24000
          : key === 'text'
            ? 16000
            : key.endsWith('At')
              ? 40
              : key === 'url' || key === 'sourceUrl'
                ? 2048
                : key === 'summary' || key === 'caveat'
                  ? 500
                  : 160
      if (typeof field === 'string' && field.length <= limit) (defaults[name] as Record<string, string>)[key] = field
    }
  }
  if (!['line', 'bar', 'hbar', 'stacked', 'stat'].includes(defaults.chart.kind)) defaults.chart.kind = 'line'
  return defaults
}
export function chartDraft(block: ChartBlock): ToolDrafts['chart'] {
  return {
    kind: block.chart,
    title: block.title,
    summary: block.summary,
    unit: block.unit ?? '',
    source: block.source.label,
    sourceUrl: block.source.url ?? '',
    caveat: block.caveat ?? '',
    table: [
      ['Label', ...block.series.map((s) => s.name)],
      ...block.labels.map((label, i) => [label, ...block.series.map((s) => s.values[i] ?? '')]),
    ]
      .map((r) => r.join('\t'))
      .join('\n'),
  }
}
export function tableDraft(block: TableBlock): ToolDrafts['table'] {
  return {
    title: block.title,
    source: block.source.label,
    sourceUrl: block.source.url ?? '',
    data: [block.columns, ...block.rows.map((row) => row.map((v) => v ?? ''))].map((r) => r.join('\t')).join('\n'),
  }
}
export function evidenceDraft(block: EvidenceBlock): ToolDrafts['evidence'] {
  return {
    title: block.title,
    text: block.text,
    source: block.source.label,
    url: block.source.url,
    capturedAt: block.source.capturedAt,
    updatedAt: block.source.updatedAt ?? '',
  }
}
export function attachmentTitle(block: ContentBlock) {
  if (block.type === 'image') return block.alt || 'Add an image description'
  if (block.type === 'video') return block.description || 'Add a video description'
  if ('title' in block && block.title) return block.title
  if ('url' in block) return block.url
  return block.type === 'text' ? 'Text' : block.type === 'code' ? 'Code snippet' : 'Attachment'
}
export function markdownSelection(text: string, start: number, end: number, kind: 'bold' | 'list' | 'link') {
  const selected = text.slice(start, end)
  const replacement =
    kind === 'bold'
      ? `**${selected || 'bold text'}**`
      : kind === 'link'
        ? `[${selected || 'link text'}](https://)`
        : (selected || 'List item')
            .split('\n')
            .map((line) => `- ${line}`)
            .join('\n')
  return {
    text: text.slice(0, start) + replacement + text.slice(end),
    start: start + (kind === 'list' ? 2 : kind === 'bold' ? 2 : 1),
    end: start + replacement.length - (kind === 'bold' ? 2 : kind === 'link' ? 11 : 0),
  }
}

export function contributorDescription(person: Person): string {
  if (person.kind !== 'agent') return person.username ? `@${person.username}` : 'Person'
  if (!person.agent) return 'Agent · identity not configured'
  const { project, instance, environment, responsible } = person.agent
  return [
    project,
    instance,
    environment,
    `for ${responsible.name}${responsible.username ? ` (@${responsible.username})` : ''}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function contributorOptionLabel(person: Person, people: readonly Person[]): string {
  const label = `${person.name}${person.kind === 'agent' ? ' · Agent' : ''}`
  return people.some((other) => other.id !== person.id && other.name === person.name)
    ? `${label} · ${person.agent?.instance ?? person.username ?? person.id}`
    : label
}
/** "m:ss Title", one per line; null when a line is not a chapter, times do not ascend or pass the last second. */
export function parseChapters(text: string, lastSecond = 600): { at: number; title: string }[] | null {
  const chapters: { at: number; title: string }[] = []
  for (const line of text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)) {
    const match = line.match(/^(\d{1,2}):([0-5]\d)\s+(\S.*)$/)
    if (!match) return null
    chapters.push({ at: Number(match[1]) * 60 + Number(match[2]), title: match[3].slice(0, 120) })
  }
  return chapters.length <= 24 && chapters.every((c, i) => c.at <= lastSecond && (i === 0 || c.at > chapters[i - 1].at))
    ? chapters
    : null
}
export const chapterText = (chapters: { at: number; title: string }[] = []) =>
  chapters.map((c) => `${timecode(c.at)} ${c.title}`).join('\n')
