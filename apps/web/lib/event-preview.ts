import { type ContentBlock, immersiveEvidenceIndex, type TimelineEvent, textTitle } from '@opentimeline/events'

export const previewTableRows = 3
export const homePreviewTableRows = 6
export const homePreviewTextLimit = 1200

function previewVisual(block: ContentBlock | undefined) {
  return block?.type === 'image' || block?.type === 'video' || block?.type === 'chart' || block?.type === 'table'
    ? block
    : undefined
}

/** What a feed card shows of a post, and whether opening it in place shows more than the card. */
export function previewOf(
  event: TimelineEvent,
  excerpt?: string,
  {
    searching = false,
    evidenceCards = false,
    home = false,
  }: {
    searching?: boolean
    evidenceCards?: boolean
    home?: boolean
  } = {},
) {
  const content = searching || excerpt ? event.content : (event.readingEdition?.content ?? event.content)
  const textBlock = content.find((b) => b.type === 'text')
  const plainText = textBlock?.text
  const text = plainText ?? content.find((b) => b.type === 'prompt' || b.type === 'code')?.text ?? ''
  const [first, ...rest] = text.split('\n\n')
  const searchTitle = textBlock?.format === 'markdown' ? /^\s*\*\*([^*\n]{1,160})\*\*/.exec(text)?.[1] : undefined
  const title =
    event.presentation?.title ??
    (searching || excerpt ? (searchTitle ?? textTitle(content)) : undefined) ??
    (plainText && textBlock?.format !== 'markdown' && rest.length && first.length <= 200 ? first : '')
  const body = title === first ? rest.join('\n\n') : text
  const summary = event.readingEdition
    ? text
    : (event.presentation?.summary ?? (evidenceCards ? event.activity?.summary : undefined) ?? body)
  const attachments = content.filter((b) => b.type !== 'text')
  const selected = event.readingEdition ? undefined : event.presentation?.previewBlock
  // A video (such as a recap) is what people watch first, so it leads the card over an image or chart.
  const chosen = selected === undefined ? undefined : content[selected]
  const evidence = evidenceCards
    ? immersiveEvidenceIndex(
        content.map((block) => block.type),
        selected,
      )
    : undefined
  const visual = evidenceCards
    ? evidence === undefined
      ? undefined
      : content[evidence]
    : (previewVisual(chosen) ??
      (selected === undefined
        ? (content.find((b) => b.type === 'video') ??
          content.find((b) => b.type === 'image' || b.type === 'chart' || (home && b.type === 'table')))
        : undefined))
  const long = Boolean(
    event.readingEdition || excerpt || title || text.length > 600 || attachments.length > 0 || content.length > 2,
  )
  // Beyond a summary cut on screen (measured by the card), the card hides more when the summary stands in for the
  // body, a long summary is shortened, or blocks other than the text and the visual wait in the post.
  const hidesMore = Boolean(
    excerpt ||
      event.readingEdition ||
      summary.length > (home ? homePreviewTextLimit : 600) ||
      summary !== body ||
      (visual?.type === 'table' && visual.rows.length > (home ? homePreviewTableRows : previewTableRows)) ||
      content.some((b) => b !== textBlock && b !== visual),
  )
  return { content, textBlock, title, summary, attachments, visual, long, hidesMore }
}
