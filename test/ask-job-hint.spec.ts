import assert from 'node:assert/strict'
import { test } from 'node:test'
import { jobAskedFor } from '../apps/web/lib/ask-target.ts'

const jobs = [
  { name: 'video-recap', title: 'Video recap' },
  { name: 'story-report', title: 'HTML report' },
  { name: 'fix', title: 'Fix it' },
]

test('a question that names a job in words offers that job, matched on its title', () => {
  assert.equal(jobAskedFor('Sum up this with a video for me', jobs)?.name, 'video-recap')
  assert.equal(jobAskedFor('Two short videos, please', jobs)?.name, 'video-recap')
  assert.equal(jobAskedFor('Can you write an HTML report of this story?', jobs)?.name, 'story-report')
  assert.equal(jobAskedFor('Recap the reports', jobs)?.name, 'video-recap')
})

test('an ordinary question offers nothing; the job name and short words never match', () => {
  assert.equal(jobAskedFor('What changed in this story since Monday?', jobs), undefined)
  assert.equal(jobAskedFor('Can you fix it?', jobs), undefined)
  assert.equal(jobAskedFor('', jobs), undefined)
  assert.equal(jobAskedFor('video', []), undefined)
})
