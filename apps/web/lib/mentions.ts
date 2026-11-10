import type { Person } from '@opentimeline/events'

export function mentionAt(text: string, start: number, end = start) {
  if (start !== end) return null
  const before = text.slice(0, start)
  // Code and existing Markdown destinations are source text, not recipient input.
  if ((before.match(/```/g)?.length ?? 0) % 2 || (before.split('\n').at(-1)?.match(/`/g)?.length ?? 0) % 2) return null
  const match = before.match(/(?:^|[\s(])@([^\s@()[\]`]{0,48})$/u)
  return match ? { start: start - match[1].length - 1, end: start, query: match[1] } : null
}
export function mentionMatches(people: Person[], actorId: string, query: string) {
  const q = query.toLocaleLowerCase()
  return people
    .filter(
      (p) =>
        p.id !== actorId &&
        p.active !== false &&
        !p.retiredAt &&
        `${p.name} ${p.username ?? ''} ${p.agent?.instance ?? ''} ${p.agent?.responsible.name ?? ''}`
          .toLocaleLowerCase()
          .includes(q),
    )
    .slice(0, 6)
}
export function mentionText(person: Person) {
  return `@${person.username ?? person.name}`
}
/** People are notified; an agent is asked instead (ADR 0038), so agent ids never travel as web mentions. */
export function peopleOnly(ids: readonly string[], people: readonly Person[]) {
  return ids.filter((id) => people.find((p) => p.id === id)?.kind !== 'agent')
}
