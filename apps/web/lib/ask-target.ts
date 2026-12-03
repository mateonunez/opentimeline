import type { Person, TimelineEvent } from '@opentimeline/events'

export function askTarget(event: TimelineEvent, people: Person[], parent?: TimelineEvent | null): Person | undefined {
  if (event.deleted) return
  const id =
    event.actor.kind === 'agent'
      ? event.actor.id
      : (event.ask?.targetActorId ??
        (parent?.id === event.parentId && parent.actor.kind === 'agent' ? parent.actor.id : undefined))
  return people.find((person) => person.id === id && canAnswerAsk(person))
}

/** Agents a member may ask right now; the server re-checks every Ask. */
export function canAnswerAsk(person: Person) {
  return (
    person.kind === 'agent' &&
    Boolean(person.askEnabled) &&
    person.active !== false &&
    !person.retiredAt &&
    person.role !== 'reader'
  )
}

/** Keep the chosen recipient when the directory changes, including when that recipient can no longer be selected. */
export function askRecipient(people: Person[], id: string | undefined, fallback?: Person) {
  return id
    ? people.find((person) => person.id === id && (person.kind === 'agent' || person.active !== false))
    : fallback
}

export function agentAvailability(person: Person, now: number | null = Date.now()) {
  if (person.retiredAt)
    return {
      state: 'unavailable',
      label: 'Retired',
      detail: 'This agent was retired and cannot accept questions.',
    } as const
  if (person.active === false || person.role === 'reader')
    return { state: 'unavailable', label: 'Ask unavailable', detail: 'This instance cannot accept questions.' } as const
  if (!person.askEnabled)
    return {
      state: 'paused',
      label: 'Ask paused',
      detail: 'The responsible person can enable Ask for this instance.',
    } as const
  if (!person.askLastSeenAt)
    return {
      state: 'setup',
      label: 'Ask setup incomplete',
      detail:
        'This agent is connected to Timeline, but its Ask responder has never connected. Its operator needs to complete onboarding before it can answer.',
    } as const
  const observed = person.askLastSeenAt ? Date.parse(person.askLastSeenAt) : NaN
  if (now !== null && Number.isFinite(observed) && now >= observed && now - observed < 90000)
    return {
      state: 'recent',
      label: 'Responder checked in',
      detail: 'Recent contact was observed. Response time is not guaranteed.',
    } as const
  return {
    state: 'unconfirmed',
    label: 'Connection unconfirmed',
    detail: 'Your question can wait in the queue until this responder connects.',
  } as const
}
/** The command or action a permission request names, for one line of a run log (ADR 0043). */
export function permissionCommand(request: string) {
  const code = /```[a-z]*\n([\s\S]*?)\n```/.exec(request)?.[1]
  const legacy = /\*\*(.+?)\*\*/s.exec(request)?.[1]
  return (code ?? legacy ?? request)
    .replace(/\s*\\\n\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(^|[\s:'"])\/(?:Users|home)\/[^/\s]+\//g, '$1~/')
    .trim()
    .slice(0, 240)
}
/** Whether a person's choice on a permission request let the call run. */
export const permissionAllowed = (choice: string | null) => Boolean(choice && !/^(deny|reject|no)\b/i.test(choice))

const titleWords = (text: string) => (text.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((w) => w.replace(/s$/, ''))

/**
 * The job a question asks for in words ("sum this up with a video"), matched on the words of the job's title. An
 * agent cannot start a job from a plain answer, so the composer offers it; Answer stays the choice until the person
 * picks the job.
 */
export function jobAskedFor<J extends { title: string }>(text: string, jobs: J[]): J | undefined {
  const words = new Set(titleWords(text))
  return jobs.find((j) => titleWords(j.title).some((w) => words.has(w)))
}
