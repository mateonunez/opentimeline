import type { ContentBlock } from '@opentimeline/events'

/**
 * The block a text artifact previews as, through this app's own renderers: Markdown as a post renders it (no raw
 * HTML), JSON pretty-printed, CSV and plain text as code. HTML stays on the sandboxed artifact origin (ADR 0032).
 */
export function textArtifactBlock(mediaType: string, text: string): ContentBlock | null {
  if (mediaType === 'text/markdown') return { type: 'text', format: 'markdown', text }
  if (mediaType === 'application/json') {
    let pretty = text
    try {
      pretty = JSON.stringify(JSON.parse(text), null, 2)
    } catch {}
    return { type: 'code', language: 'json', text: pretty }
  }
  if (mediaType === 'text/csv') return { type: 'code', language: 'csv', text }
  if (mediaType === 'text/plain') return { type: 'code', language: 'text', text }
  return null
}
