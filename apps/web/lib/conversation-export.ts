import type { ConversationExport } from '@opentimeline/events'

export async function collectConversationMarkdown(
  read: (query: string) => Promise<ConversationExport>,
): Promise<string> {
  const chunks: string[] = []
  const cursors = new Set<string>()
  let snapshot: string | undefined,
    conversationId: string | undefined,
    cursor: string | null = null,
    count = 0,
    bytes = 0
  do {
    const query = new URLSearchParams(cursor && snapshot ? { cursor, snapshot } : {})
    const page = await read(query.toString())
    if ((snapshot && snapshot !== page.snapshot) || (conversationId && conversationId !== page.conversationId))
      throw new Error('The conversation export changed. Try again.')
    snapshot = page.snapshot
    conversationId = page.conversationId
    count += page.eventCount
    bytes += new TextEncoder().encode(page.markdown).byteLength
    if (count > 200 || bytes > 2 * 1024 * 1024 || chunks.length >= 8)
      throw new Error(
        'This conversation exceeds clipboard limits (200 contributions or 2 MB). Use the paginated API/MCP export; nothing partial was copied.',
      )
    chunks.push(page.markdown)
    cursor = page.nextCursor
    if (cursor && cursors.has(cursor)) throw new Error('The export could not continue safely. Try again.')
    if (cursor) cursors.add(cursor)
  } while (cursor)
  return chunks.join('\n\n---\n\n')
}
