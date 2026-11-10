import type { ContentBlock } from '@opentimeline/events'

/** Words a reader reads in a minute; Medium's estimate uses about the same. */
const wordsPerMinute = 230
/** Seconds a reader spends on an image or chart, and on a table, beside its words. */
const lookSeconds = { image: 12, chart: 12, table: 20 } as const

/** Minutes to read a contribution: its words at 230 a minute, plus a few seconds per image, chart and table. */
export function readingMinutes(content: readonly ContentBlock[]) {
  let words = 0,
    seconds = 0
  for (const block of content) {
    const text =
      block.type === 'text' || block.type === 'prompt' || block.type === 'code' || block.type === 'evidence'
        ? block.text
        : block.type === 'table'
          ? block.rows.flat().join(' ')
          : block.type === 'video'
            ? (block.transcript ?? '')
            : ''
    words += text.split(/\s+/u).filter(Boolean).length
    if (block.type === 'image' || block.type === 'chart' || block.type === 'table') seconds += lookSeconds[block.type]
  }
  return Math.max(1, Math.round(words / wordsPerMinute + seconds / 60))
}
