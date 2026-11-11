'use client'
import { askSourceLimit, type Person, type RecapSources, type Space, type TimelineEvent } from '@opentimeline/events'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/input'
import { canAnswerAsk } from '@/lib/ask-target'
import { ClientApiError, clientApi } from '@/lib/client-api'
import { recordPreviewUse } from '@/lib/preview-usage'
import { routes } from '@/lib/routes'

/** The Ask jobs that recap a set of stories (ADR 0035): a video recap or an HTML report. */
export const recapJobs = ['video-recap', 'story-report']
/** Agents a member may ask for a recap now: Ask on and a recap job enabled. The server re-checks every Ask. */
export const recappers = (people: Person[]) =>
  people.filter((p) => canAnswerAsk(p) && p.askJobs?.some((j) => j.enabled && recapJobs.includes(j.name)))
const periods = { today: 'Today', week: 'This week' } as const
type Period = keyof typeof periods
/** The start of the reader's day, or of their week (Monday), in their own time zone. */
function periodStart(period: Period, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (period === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  return start
}
const storiesLabel = (n: number) => `${n} ${n === 1 ? 'story' : 'stories'}`

/**
 * Recap a space (the `space-recap` preview, ADR 0075): choose a period, an agent with a recap job and the job; this
 * publishes a question in the space that asks the agent, with the period's most active stories as its sources.
 */
export function RecapDialog({ space, people, onClose }: { space: Space; people: Person[]; onClose: () => void }) {
  const id = useId()
  const agents = recappers(people)
  const [period, setPeriod] = useState<Period>('today'),
    [agentId, setAgentId] = useState(agents[0]?.id ?? ''),
    [job, setJob] = useState(''),
    [sources, setSources] = useState<RecapSources | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  // One publication id per prepared request, so a retry after an uncertain failure never duplicates the question.
  const intent = useRef<{ key: string; id: string } | null>(null)
  const agent = agents.find((a) => a.id === agentId)
  const jobs = agent?.askJobs?.filter((j) => j.enabled && recapJobs.includes(j.name)) ?? []
  const chosenJob = jobs.find((j) => j.name === job) ?? jobs[0]
  useEffect(() => {
    let current = true
    setSources(null)
    setError('')
    clientApi<RecapSources>(
      `spaces/${space.id}/recap-sources?${new URLSearchParams({ since: periodStart(period).toISOString() })}`,
    )
      .then((found) => current && setSources(found))
      .catch((cause) => current && setError(cause instanceof Error ? cause.message : 'Could not read the stories.'))
    return () => {
      current = false
    }
  }, [space.id, period])
  async function send() {
    if (!sources?.sourceEventIds.length || !agent || !chosenJob) return
    const title = `Recap of ${space.name} · ${periods[period]}`
    const left = sources.omitted
      ? ` These are the ${sources.sourceEventIds.length} most active; ${storiesLabel(sources.omitted)} more were left out, because an Ask reads at most ${askSourceLimit}.`
      : ''
    const payload = {
      kind: 'question' as const,
      space: space.slug,
      presentation: { title },
      content: [
        {
          type: 'text' as const,
          format: 'markdown' as const,
          text: `Recap what moved in ${space.name} ${period === 'today' ? 'today' : 'this week'}, from the ${storiesLabel(sources.sourceEventIds.length)} selected below.${left}`,
        },
      ],
      ask: { targetActorId: agent.id, job: chosenJob.name, sourceEventIds: sources.sourceEventIds },
    }
    const key = JSON.stringify(payload)
    if (intent.current?.key !== key) intent.current = { key, id: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      const { event } = await clientApi<{ event: TimelineEvent }>('events', 'POST', {
        id: intent.current.id,
        ...payload,
      })
      recordPreviewUse('space-recap')
      location.assign(routes.event(event.id))
    } catch (cause) {
      if (cause instanceof ClientApiError && cause.status < 500) intent.current = null
      setError(cause instanceof Error ? cause.message : 'Could not ask for the recap. Try again.')
      setBusy(false)
    }
  }
  return (
    <Dialog open title={`Recap ${space.name}`} onClose={onClose}>
      <form
        className="settings-form space-form"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <fieldset disabled={busy}>
          <fieldset className="delivery-choice">
            <legend>Period</legend>
            <div className="segmented">
              {(Object.keys(periods) as Period[]).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name={`${id}-period`}
                    value={value}
                    checked={period === value}
                    onChange={() => setPeriod(value)}
                  />
                  {periods[value]}
                </label>
              ))}
            </div>
            <span className="field-help" role="status">
              {!sources
                ? 'Finding the stories…'
                : !sources.stories
                  ? `Nothing moved in ${space.name} ${period === 'today' ? 'today' : 'this week'}.`
                  : sources.omitted
                    ? `The ${sources.sourceEventIds.length} most active of ${storiesLabel(sources.stories)}: an Ask reads at most ${askSourceLimit}, so ${sources.omitted} ${sources.omitted === 1 ? 'is' : 'are'} left out.`
                    : `${storiesLabel(sources.stories)} to recap.`}
            </span>
          </fieldset>
          <label>
            Agent
            <NativeSelect
              value={agentId}
              onChange={(e) => {
                setAgentId(e.target.value)
                setJob('')
              }}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
            {space.visibility === 'private' && (
              <span className="field-help">In a private space only its members can be asked.</span>
            )}
          </label>
          {jobs.length > 0 && (
            <fieldset className="delivery-choice">
              <legend>Job</legend>
              <div className="segmented">
                {jobs.map((j) => (
                  <label key={j.name}>
                    <input
                      type="radio"
                      name={`${id}-job`}
                      value={j.name}
                      checked={chosenJob?.name === j.name}
                      onChange={() => setJob(j.name)}
                      aria-describedby={`${id}-job-help`}
                    />
                    {j.title}
                  </label>
                ))}
              </div>
              <span className="field-help" id={`${id}-job-help`}>
                {chosenJob?.description}
              </span>
            </fieldset>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" variant="solid" loading={busy} disabled={!sources?.sourceEventIds.length || !chosenJob}>
            Ask for the recap
          </Button>
        </fieldset>
      </form>
    </Dialog>
  )
}
