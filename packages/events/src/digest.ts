import type pg from 'pg'
import type { Principal } from './schema.ts'

/** Twice-a-day digest (ADR 0047): Following delivers what moved at these local hours, in the reader's own time zone. */
export const digestHours = [9, 18] as const

/** An IANA zone name the runtime knows ("Europe/Rome", "UTC"); offsets such as "+01:00" are not names. */
export function isTimeZone(name: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(name)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    return true
  } catch {
    return false
  }
}

/** The previous, last and next slot boundaries around `now` (last <= now < next), correct across DST changes. */
export function digestSlots(timeZone: string, now: Date): { previous: Date; last: Date; next: Date } {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  })
  // The wall clock at an instant, read as if it were UTC.
  const wall = (at: number) => {
    const part = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, Number(p.value)]))
    return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second)
  }
  const instant = (local: number) => {
    const guess = local - (wall(local) - local)
    // Measure the offset again at the guess: it differs when a DST change lies between the two.
    return local - (wall(guess) - guess)
  }
  const today = new Date(wall(Math.floor(now.getTime() / 1000) * 1000))
  const slots = [-1, 0, 1].flatMap((day) =>
    digestHours.map((hour) =>
      instant(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + day, hour)),
    ),
  )
  const i = slots.findLastIndex((slot) => slot <= now.getTime())
  return { previous: new Date(slots[i - 1]), last: new Date(slots[i]), next: new Date(slots[i + 1]) }
}

/**
 * SQL over a notification `n`: it has reached the bell. `boundary` names a parameter holding the last slot, null
 * outside digest mode. Anything addressed to the reader bypasses the digest: a mention (questions and Asks for the
 * reader carry one, ADR 0039) or a reply to the reader's own contribution.
 */
export const delivered = (boundary: string) =>
  `(${boundary}::timestamptz IS NULL OR n.created_at<${boundary}::timestamptz OR n.reason='mention' OR EXISTS(
    SELECT 1 FROM events de JOIN events dp ON dp.organization_id=de.organization_id AND dp.id=de.parent_id
    WHERE de.organization_id=n.organization_id AND de.id=n.event_id AND dp.actor_id=n.actor_id))`

/** The reader's slots when they chose the digest and its preview is on; null means every notification is delivered. */
export async function readerDigest(pool: pg.Pool, p: Principal, now = new Date()) {
  if (!p.featurePreviews?.digest) return null
  const r = await pool.query(
    "SELECT preferences->>'notificationDelivery' AS delivery,preferences->>'timeZone' AS zone FROM memberships WHERE organization_id=$1 AND actor_id=$2",
    [p.organization.id, p.actor.id],
  )
  const { delivery, zone } = r.rows[0] ?? {}
  if (delivery !== 'digest') return null
  const timeZone = zone && isTimeZone(zone) ? zone : 'UTC'
  return { timeZone, ...digestSlots(timeZone, now) }
}
