import {
  Block,
  type ContentBlock,
  chartIssue,
  embedSource,
  evidenceIssue,
  Id,
  PublishInput,
  publicationLength,
  safeLink,
  tableIssue,
} from '@opentimeline/events'
import { Value } from '@sinclair/typebox/value'

export function composerDraftNotice(saved: boolean, uncertain = false): string {
  if (!saved) return 'Draft not saved — keep this tab open'
  return uncertain
    ? 'The last send was not confirmed. Its exact content is saved in this tab.'
    : 'Draft saved in this tab'
}

const draftMetadata = new Set(['kind', 'mode', 'space', 'askId', 'askJob', 'panel', 'pendingTool', 'editIndex'])
const hasValue = (value: unknown) =>
  typeof value === 'string' ? Boolean(value.trim()) : Array.isArray(value) ? value.length > 0 : Boolean(value)

export function hasComposerDraft(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return true
  return Object.entries(value).some(([key, field]) => {
    if (draftMetadata.has(key)) return false
    if (key !== 'tools' || !field || typeof field !== 'object' || Array.isArray(field)) return hasValue(field)
    return Object.values(field).some((tool) =>
      tool && typeof tool === 'object' && !Array.isArray(tool)
        ? Object.entries(tool).some(([name, content]) => name !== 'kind' && hasValue(content))
        : hasValue(tool),
    )
  })
}

export function moveComposerDraft(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  source: string,
  target: string,
  draft: string,
): 'moved' | 'occupied' | 'unavailable' {
  try {
    const existing = storage.getItem(target)
    // An identical copy can finish a move interrupted while removing its source.
    if (existing !== null && existing !== draft) {
      try {
        if (hasComposerDraft(JSON.parse(existing))) return 'occupied'
      } catch {
        return 'occupied'
      }
    }
    storage.setItem(target, draft)
    storage.removeItem(source)
    return 'moved'
  } catch {
    return 'unavailable'
  }
}

export function restoreBlocks(value: unknown): ContentBlock[] {
  if (!Array.isArray(value) || value.length > 11) return []
  return value.filter((block): block is ContentBlock => {
    if (!block || typeof block !== 'object') return false
    // An upload not yet described is a valid draft; publishing still requires the description.
    const described =
      block.type === 'image' && block.alt === ''
        ? { ...block, alt: 'Draft' }
        : block.type === 'video' && block.description === ''
          ? { ...block, description: 'Draft' }
          : block.type === 'artifact'
            ? { ...block, title: block.title || 'Draft', description: block.description || 'Draft' }
            : block
    if (!Value.Check(Block, described)) return false
    if (block.type === 'evidence') return !evidenceIssue(block)
    if (block.type === 'table') return !tableIssue(block)
    if (block.type === 'chart') return !chartIssue(block)
    return block.type === 'link' ? safeLink(block.url) : block.type === 'embed' ? Boolean(embedSource(block.url)) : true
  })
}

/** A saved unknown outcome can only replay the prepared publication in its original composer. */
export function restorePublicationIntent(
  value: unknown,
  parentId?: string,
  supersedesId?: string,
): { id: string; payload: Omit<import('@opentimeline/events').Publish, 'id'> } | null {
  if (!value || typeof value !== 'object') return null
  const saved = value as Record<string, unknown>
  if (
    typeof saved.intent !== 'string' ||
    !Value.Check(Id, saved.intent) ||
    typeof saved.lastPayload !== 'string' ||
    saved.lastPayload.length > 96000
  )
    return null
  try {
    const payload = JSON.parse(saved.lastPayload)
    if (
      !payload ||
      typeof payload !== 'object' ||
      'id' in payload ||
      payload.origin ||
      (payload.ask && !parentId) ||
      payload.parentId !== parentId ||
      payload.supersedesId !== supersedesId
    )
      return null
    const prepared = { ...payload, id: saved.intent }
    if (!Value.Check(PublishInput, prepared)) return null
    const { id, ...body } = prepared
    return { id, payload: body }
  } catch {
    return null
  }
}

/** Validate the prepared wire shape before reserving an id or attempting publication. */
export function composerPublicationIssue(
  input: import('@opentimeline/events').Publish,
  checkMinimum = true,
): { field: 'correction' | 'details' | 'content'; message: string } | null {
  if (input.supersedesId && !input.origin && !input.correctionReason?.trim())
    return { field: 'correction', message: 'Explain what changed before publishing this correction.' }
  if (input.correctionReason && !input.supersedesId)
    return { field: 'correction', message: 'A correction must identify the earlier post.' }
  if ((input.topics?.length ?? 0) > 5 || input.topics?.some((t) => !t.trim() || t.length > 48))
    return { field: 'details', message: 'Use up to five topics, each within 48 characters.' }
  if (input.presentation?.previewBlock !== undefined && !input.content[input.presentation.previewBlock])
    return {
      field: 'details',
      message: 'The selected preview is no longer in the post. Choose an existing attachment.',
    }
  if (!input.content.length || input.content.length > 12)
    return { field: 'content', message: 'Use between one and twelve content blocks.' }
  if (input.content.filter((b) => b.type === 'image').length > 4)
    return { field: 'content', message: 'Attach up to four images.' }
  if (new TextEncoder().encode(JSON.stringify(input.content)).byteLength > 32000)
    return { field: 'content', message: 'Keep the combined content within 32 KB. Shorten the text or an attachment.' }
  for (const block of input.content) {
    if ('text' in block && !block.text.trim())
      return { field: 'content', message: 'Add meaningful text to each text attachment or remove it.' }
    if (block.type === 'image' && !block.alt.trim())
      return { field: 'content', message: 'Add a description for each image.' }
    if (block.type === 'artifact' && (!block.title.trim() || !block.description.trim()))
      return { field: 'content', message: 'Give each artifact a title and a description.' }
    const issue =
      block.type === 'chart'
        ? chartIssue(block)
        : block.type === 'table'
          ? tableIssue(block)
          : block.type === 'evidence'
            ? evidenceIssue(block)
            : null
    if (issue) return { field: 'content', message: issue }
    if (block.type === 'link' && !safeLink(block.url))
      return { field: 'content', message: 'Use an HTTP(S) link without embedded credentials.' }
    if (block.type === 'embed' && !embedSource(block.url))
      return { field: 'content', message: 'Choose a supported YouTube or Vimeo video link.' }
    if (!Value.Check(Block, block))
      return {
        field: 'content',
        message: 'An attachment is incomplete or exceeds its size limit. Review it before publishing.',
      }
  }
  if (!Value.Check(PublishInput, input))
    return {
      field: 'content',
      message: 'The post contains an invalid field. Review its text, details and attachments; your draft is kept.',
    }
  const length = publicationLength(input)
  if (checkMinimum && length.message) return { field: 'content', message: length.message }
  return null
}

export function restoreAskSources(value: unknown): string[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 15 || value.some((id) => !Value.Check(Id, id))) return null
  const ids = value.map((id: string) => id.toLowerCase())
  return new Set(ids).size === ids.length ? ids : null
}
