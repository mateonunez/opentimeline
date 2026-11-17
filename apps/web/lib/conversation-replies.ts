import type { TimelineEvent } from '@opentimeline/events'

type Message = Pick<TimelineEvent, 'id' | 'parentId' | 'sequence' | 'ask' | 'conversationId'> & {
  actor?: { id: string }
}
export interface ReplyRow<T> {
  event: T
  parent?: T
  depth: number
  missingParent: boolean
  isAskAnswer: boolean
  /** The author follows up their own message: drawn at its depth, like a thread on X, instead of stepping in. */
  selfReply: boolean
  /** That message is right above, so nothing between them needs repeating. */
  continues: boolean
}
export function orderReplies<T extends Message>(items: T[], context: T): ReplyRow<T>[] {
  const byId = new Map(items.map((e) => [e.id, e]))
  const children = new Map<string, T[]>()
  for (const item of byId.values())
    if (item.parentId && byId.has(item.parentId)) {
      const siblings = children.get(item.parentId) ?? []
      siblings.push(item)
      children.set(item.parentId, siblings)
    }
  const ascending = (a: T, b: T) =>
    BigInt(a.sequence) < BigInt(b.sequence) ? -1 : BigInt(a.sequence) > BigInt(b.sequence) ? 1 : 0
  for (const siblings of children.values()) siblings.sort(ascending)
  const all = [...byId.values()].sort((a, b) => ascending(b, a))
  const roots = all.filter((e) => !e.parentId || !byId.has(e.parentId))
  const visited = new Set<string>(),
    rows: ReplyRow<T>[] = [],
    shownDepth = new Map<string, number>()
  function walk(root: T) {
    const stack = [{ event: root, depth: 0 }]
    while (stack.length) {
      const { event, depth } = stack.pop()!
      if (visited.has(event.id)) continue
      visited.add(event.id)
      const parent = event.parentId === context.id ? context : byId.get(event.parentId ?? '')
      const isAskAnswer = parent?.ask?.responseId === event.id
      // Like a thread on X: an author's follow-up to their own message stays at its level instead of stepping in.
      const selfReply = Boolean(
        !isAskAnswer && parent && event.actor && parent.actor?.id === event.actor.id && shownDepth.has(parent.id),
      )
      const continues = selfReply && rows.at(-1)?.event.id === parent?.id
      const shown = selfReply && parent ? (shownDepth.get(parent.id) ?? 0) : Math.min(depth, 2)
      shownDepth.set(event.id, shown)
      rows.push({
        event,
        parent,
        depth: shown,
        missingParent: Boolean(event.parentId && !parent && event.parentId !== context.conversationId),
        isAskAnswer,
        selfReply,
        continues,
      })
      for (const child of [...(children.get(event.id) ?? [])].reverse()) stack.push({ event: child, depth: shown + 1 })
    }
  }
  for (const root of roots) walk(root)
  // Defensive fallback for malformed/cyclic input; every loaded contribution remains reachable once.
  for (const item of all) if (!visited.has(item.id)) walk(item)
  return rows
}
/**
 * Replies the conversation already shows elsewhere: a delegated job's permission requests, which its Ask lists as the
 * run (ADR 0043), and the reply that recorded a person's choice, which the Ask shows as "… chose …". A hidden reply
 * that someone answered stays, so no reply loses its parent.
 */
export function withoutRunNoise<T extends Message>(items: T[], context: T): T[] {
  const byId = new Map([...items, context].map((e) => [e.id, e]))
  const hidden = new Set<string>()
  for (const e of items) {
    const parent = byId.get(e.parentId ?? '')
    if (parent?.ask?.permissions?.some((p) => p.questionId === e.id)) hidden.add(e.id)
    if (parent?.ask?.choice && parent.ask.responseId === e.id) hidden.add(e.id)
  }
  for (const e of items) if (e.parentId && hidden.has(e.parentId) && !hidden.has(e.id)) hidden.delete(e.parentId)
  return items.filter((e) => !hidden.has(e.id))
}
