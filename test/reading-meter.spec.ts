import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReadingMeter, readingMeter } from '../apps/web/lib/reading-meter.ts'

test('the reading meter counts visible, active seconds and reports only what changed', () => {
  const start = 1_000_000
  const meter = createReadingMeter(start)
  for (let s = 1; s <= 10; s++) meter.tick(true, start + s * 1000)
  meter.tick(false, start + 11_000)
  meter.seen('42')
  meter.seen('7')
  meter.seen('not-a-sequence')
  assert.deepEqual(meter.take(), { dwellSeconds: 10, deepestSequence: '42', opened: true })
  assert.equal(meter.take(), null, 'nothing new since the last report')
  meter.tick(true, start + readingMeter.idleMs + 1)
  meter.seen('42')
  assert.equal(meter.take(), null, 'an idle reader adds no time, and an already reported position is not resent')
  meter.active(start + 200_000)
  for (let s = 0; s < 700; s++) meter.tick(true, start + 200_000 + s)
  meter.seen('43')
  assert.deepEqual(meter.take(), { dwellSeconds: readingMeter.maxReportSeconds, deepestSequence: '43' })
})

test('time on screen is shared by visible contributions and reported in whole seconds', () => {
  const start = 2_000_000
  const meter = createReadingMeter(start)
  for (let s = 1; s <= 3; s++) meter.tick(true, start + s * 1000, ['10', '11'])
  meter.tick(true, start + 4000, ['11'])
  meter.tick(true, start + 5000, ['bad'])
  const first = meter.take()
  assert.equal(first?.dwellSeconds, 5)
  assert.deepEqual(first?.contributions, [
    { sequence: '11', seconds: 2 },
    { sequence: '10', seconds: 1 },
  ])
  meter.tick(true, start + 6000, ['10'])
  assert.deepEqual(meter.take()?.contributions, [{ sequence: '10', seconds: 1 }], 'half seconds carry over')
  meter.tick(false, start + 7000, ['11'])
  assert.equal(meter.take(), null, 'a hidden page credits nobody')
})
