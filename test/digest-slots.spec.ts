import assert from 'node:assert/strict'
import { test } from 'node:test'
import { digestSlots, isTimeZone } from '../packages/events/src/digest.ts'

const slots = (zone: string, now: string) => {
  const s = digestSlots(zone, new Date(now))
  return { previous: s.previous.toISOString(), last: s.last.toISOString(), next: s.next.toISOString() }
}

test('slots are 09:00 and 18:00 on the local clock', () => {
  assert.deepEqual(slots('Europe/Rome', '2026-11-05T12:00:00Z'), {
    previous: '2026-11-04T17:00:00.000Z',
    last: '2026-11-05T08:00:00.000Z',
    next: '2026-11-05T17:00:00.000Z',
  })
  assert.deepEqual(slots('UTC', '2026-11-05T20:00:00Z'), {
    previous: '2026-11-05T09:00:00.000Z',
    last: '2026-11-05T18:00:00.000Z',
    next: '2026-11-06T09:00:00.000Z',
  })
  assert.deepEqual(slots('Asia/Kolkata', '2026-11-05T13:00:00Z'), {
    previous: '2026-11-05T03:30:00.000Z',
    last: '2026-11-05T12:30:00.000Z',
    next: '2026-11-06T03:30:00.000Z',
  })
})

test('a boundary belongs to the slot it opens', () => {
  const at = slots('Europe/Rome', '2026-11-05T08:00:00Z')
  assert.equal(at.last, '2026-11-05T08:00:00.000Z')
  assert.equal(at.next, '2026-11-05T17:00:00.000Z')
  assert.equal(slots('Europe/Rome', '2026-11-05T07:59:59.999Z').last, '2026-11-04T17:00:00.000Z')
})

test('around midnight the last slot is yesterday evening and the next is this morning', () => {
  for (const now of ['2026-11-05T22:59:59Z', '2026-11-05T23:00:00Z', '2026-11-05T23:30:00Z']) {
    assert.deepEqual(slots('Europe/Rome', now), {
      previous: '2026-11-05T08:00:00.000Z',
      last: '2026-11-05T17:00:00.000Z',
      next: '2026-11-06T08:00:00.000Z',
    })
  }
})

test('Rome moving to summer time (29 March 2026) keeps the local hours', () => {
  // 02:00 CET jumps to 03:00 CEST; 03:30 local is 01:30Z.
  assert.deepEqual(slots('Europe/Rome', '2026-03-29T01:30:00Z'), {
    previous: '2026-03-28T08:00:00.000Z',
    last: '2026-03-28T17:00:00.000Z',
    next: '2026-03-29T07:00:00.000Z',
  })
  assert.deepEqual(slots('Europe/Rome', '2026-03-29T12:00:00Z'), {
    previous: '2026-03-28T17:00:00.000Z',
    last: '2026-03-29T07:00:00.000Z',
    next: '2026-03-29T16:00:00.000Z',
  })
})

test('Rome moving back to winter time (25 October 2026) keeps the local hours', () => {
  // 03:00 CEST falls back to 02:00 CET; 01:30Z is 02:30 CET, after the repeated hour.
  assert.deepEqual(slots('Europe/Rome', '2026-10-25T01:30:00Z'), {
    previous: '2026-10-24T07:00:00.000Z',
    last: '2026-10-24T16:00:00.000Z',
    next: '2026-10-25T08:00:00.000Z',
  })
  assert.deepEqual(slots('Europe/Rome', '2026-10-25T09:00:00Z'), {
    previous: '2026-10-24T16:00:00.000Z',
    last: '2026-10-25T08:00:00.000Z',
    next: '2026-10-25T17:00:00.000Z',
  })
})

test('only IANA zone names are accepted', () => {
  for (const zone of ['Europe/Rome', 'UTC', 'America/Argentina/Buenos_Aires', 'Etc/GMT+3'])
    assert.ok(isTimeZone(zone), zone)
  for (const zone of ['', 'Mars/Olympus', '+01:00', 'Europe/Rome; DROP', '../etc/passwd'])
    assert.ok(!isTimeZone(zone), zone)
})
