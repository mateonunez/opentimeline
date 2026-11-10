import assert from 'node:assert/strict'
import { mock, test } from 'node:test'

// The display zone is read once at import; these cases exercise a zone with daylight saving.
process.env.NEXT_PUBLIC_TIMELINE_TIME_ZONE = 'Europe/Rome'
const { displayZone, relativeTimelineDate, timelineDate } = await import('../apps/web/lib/date.ts')

test('the display zone comes from configuration', () => assert.equal(displayZone, 'Europe/Rome'))

test('Timeline dates own their punctuation instead of WebKit/Node Intl literals', (t) => {
  const native = Intl.DateTimeFormat.prototype.formatToParts
  mock.method(Intl.DateTimeFormat.prototype, 'formatToParts', function (this: Intl.DateTimeFormat, value: Date) {
    return native.call(this, value).map((part) => (part.type === 'literal' ? { ...part, value: ' at ' } : part))
  })
  t.after(() => mock.restoreAll())
  assert.equal(timelineDate('2026-10-30T13:36:45.202Z'), '30 Oct, 14:36')
  assert.equal(timelineDate('2026-10-30T13:36:45.202Z', 'full'), '30 Oct 2026, 14:36:45 Europe/Rome')
  assert.equal(timelineDate('2026-10-30T13:36:45.202Z', 'date', 'UTC'), '30 Oct 2026')
})

test('Timeline dates preserve source UTC and Rome daylight-saving and date boundaries', () => {
  assert.equal(timelineDate('2026-07-01T00:05:09Z'), '1 Jul, 02:05')
  assert.equal(timelineDate('2026-12-31T23:05:09Z', 'date'), '1 Jan 2027')
  assert.equal(timelineDate('2026-12-31T23:05:09Z', 'date', 'UTC'), '31 Dec 2026')
  assert.equal(timelineDate('2026-12-31T23:05:09Z', 'full', 'UTC'), '31 Dec 2026, 23:05:09 UTC')
  assert.equal(timelineDate('2026-10-25T00:30:00Z'), '25 Oct, 02:30')
  assert.equal(timelineDate('2026-10-25T01:30:00Z'), '25 Oct, 02:30')
})

test('publication age uses elapsed minutes/hours, whole days below 72h, then an exact date', () => {
  const value = '2026-10-30T13:36:45.202Z',
    start = Date.parse(value),
    minute = 60000,
    hour = 60 * minute
  for (const [elapsed, label] of [
    [0, 'Just now'],
    [minute - 1, 'Just now'],
    [minute, '1m ago'],
    [59 * minute, '59m ago'],
    [hour, '1h ago'],
    [12 * hour, '12h ago'],
    [18 * hour, '18h ago'],
    [24 * hour - 1, '23h ago'],
    [24 * hour, '1 day ago'],
    [48 * hour, '2 days ago'],
    [72 * hour - 1, '2 days ago'],
    [72 * hour, '30 Oct 2026'],
    [720 * hour, '30 Oct 2026'],
    [-minute, '30 Oct 2026'],
  ] as const)
    assert.equal(relativeTimelineDate(value, start + elapsed), label)
  // A day is 24 elapsed hours, including the Rome daylight-saving transition.
  assert.equal(relativeTimelineDate('2026-10-24T12:00:00Z', Date.parse('2026-10-25T11:00:00Z')), '23h ago')
  assert.equal(relativeTimelineDate('2026-10-24T12:00:00Z', Date.parse('2026-10-25T12:00:00Z')), '1 day ago')
})
