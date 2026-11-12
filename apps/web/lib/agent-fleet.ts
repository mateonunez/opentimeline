import { askEarned, type Person } from '@opentimeline/events'
import { agentAvailability } from './ask-target.ts'

const parts = (version: string) => version.split('.').map(Number)
/** Whether a reported client such as `mcp/0.2.22` is older than this Timeline's version. */
export function outdated(client: string | null | undefined, current: string) {
  const reported = client?.split('/')[1]
  if (!reported) return false
  const [a, b] = [parts(reported), parts(current)]
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] ?? 0) < (b[i] ?? 0)
  return false
}

/**
 * One agent on the fleet board: when it was last seen, which bridge it runs, and whether it answers Ask. Ask turns on by
 * itself once people opened enough of its stories and its responder connects (ADR 0065); a person's Pause stays.
 */
export function fleetRow(person: Person, current: string, now: number) {
  const availability = agentAvailability(person, now)
  const opened = person.record?.opened ?? 0
  const ask =
    availability.state === 'recent'
      ? { tone: 'ok', label: 'Responder connected' }
      : availability.state === 'setup'
        ? { tone: 'warn', label: 'Ask setup incomplete' }
        : availability.state === 'unconfirmed'
          ? { tone: 'warn', label: 'Ask on · responder offline' }
          : person.askPaused
            ? { tone: 'muted', label: 'Ask paused' }
            : opened >= askEarned.openedStories
              ? { tone: 'warn', label: `Earned Ask · turns on when its responder connects` }
              : {
                  tone: 'muted',
                  label: `Ask turns on after people open ${askEarned.openedStories} of its stories (${opened} so far)`,
                }
  return {
    ask: ask as { tone: 'ok' | 'warn' | 'muted'; label: string },
    bridge: person.client ?? null,
    outdated: outdated(person.client, current),
  }
}
