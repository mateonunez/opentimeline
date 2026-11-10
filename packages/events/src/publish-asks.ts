import type pg from 'pg'
import { TimelineError } from './result.ts'
import type { OrganizationSettings, Person, Principal, Publish } from './schema.ts'
import type { Core } from './service-core.ts'

export type AskAnswer = { id: string; lease?: string; contextReceiptId?: string; choice?: string }

/**
 * A publication that answers an Ask: a person answers one aimed at them while it is open, with one offered choice
 * (ADR 0039); an agent answers under its live lease, with the context receipt its selected sources require (ADR 0023).
 */
export async function checkAnswer(
  db: pg.PoolClient,
  p: Principal,
  input: Publish,
  answer: AskAnswer,
  member: Person,
  settings: OrganizationSettings,
) {
  if (answer && p.actor.kind === 'human') {
    // A person answers an Ask aimed at them (ADR 0039): no lease, while it is open, with one offered choice.
    const job = await db.query(
      'SELECT * FROM ask_requests WHERE organization_id=$1 AND id=$2 AND target_actor_id=$3 FOR UPDATE',
      [p.organization.id, answer.id, p.actor.id],
    )
    const q = job.rows[0]
    if (!q) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
    if (input.id !== q.reply_id || input.parentId !== q.question_id)
      throw new TimelineError('ASK_PAUSED', 'Answer this Ask with its own reply.', 403)
    if (q.state !== 'answered' && (q.state !== 'queued' || q.expires_at <= new Date()))
      throw new TimelineError('ASK_CLOSED', 'This Ask was already answered, cancelled or has expired.', 409)
    if (answer.choice !== undefined && !q.options.includes(answer.choice))
      throw new TimelineError('INVALID_CHOICE', 'Choose one of the options this Ask offers.')
    if (q.state === 'answered' && q.choice !== (answer.choice ?? null))
      throw new TimelineError('ASK_CLOSED', 'This Ask was already answered with another choice.', 409)
  } else if (answer) {
    const original = await db.query(
      'SELECT q.question_id,e.parent_id AS context_id FROM ask_requests q JOIN events e ON e.organization_id=q.organization_id AND e.id=q.question_id WHERE q.organization_id=$1 AND q.id=$2 AND q.target_actor_id=$3',
      [p.organization.id, answer.id, p.actor.id],
    )
    if (!original.rowCount) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
    const sources = await db.query(
      'SELECT id,deleted_at FROM events WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE',
      [p.organization.id, [original.rows[0].question_id, original.rows[0].context_id]],
    )
    if (sources.rows.some((e) => e.deleted_at))
      throw new TimelineError('ASK_CANCELLED', 'The question or conversation was deleted.', 409)
    const job = await db.query(
      'SELECT * FROM ask_requests WHERE organization_id=$1 AND id=$2 AND target_actor_id=$3 FOR UPDATE',
      [p.organization.id, answer.id, p.actor.id],
    )
    const q = job.rows[0]
    if (!q) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
    if (
      q.lease !== answer.lease ||
      (q.state !== 'answered' && (q.state !== 'claimed' || q.lease_until <= new Date() || q.expires_at <= new Date()))
    )
      throw new TimelineError('ASK_LEASE_LOST', 'This response lease is no longer active.', 409)
    if (q.source_event_ids.length && !answer.contextReceiptId)
      throw new TimelineError(
        'ASK_CONTEXT_REQUIRED',
        'This Ask includes selected sources. Prepare and attach its context receipt before answering.',
        409,
      )
    if (answer.contextReceiptId) {
      const receipt = await db.query(
        'SELECT id,markdown,event_ids FROM ask_context_receipts WHERE organization_id=$1 AND id=$2 AND ask_id=$3 AND actor_id=$4 FOR SHARE',
        [p.organization.id, answer.contextReceiptId, answer.id, p.actor.id],
      )
      if (
        !receipt.rowCount ||
        !receipt.rows[0].markdown ||
        q.source_event_ids.some((id: string) => !receipt.rows[0].event_ids.includes(id)) ||
        (q.state === 'answered' && q.context_receipt_id !== answer.contextReceiptId)
      )
        throw new TimelineError(
          'ASK_CONTEXT_CHANGED',
          'The provided context is no longer available for this answer.',
          409,
        )
      await db.query('UPDATE ask_requests SET context_receipt_id=$3 WHERE organization_id=$1 AND id=$2', [
        p.organization.id,
        answer.id,
        answer.contextReceiptId,
      ])
    } else if (q.state === 'answered' && q.context_receipt_id) {
      throw new TimelineError('ASK_CONTEXT_CHANGED', 'Retry the answer with its original context receipt.', 409)
    }
    if (
      !member.askEnabled ||
      !settings.agentPublishingEnabled ||
      input.id !== q.reply_id ||
      input.parentId !== q.question_id
    )
      throw new TimelineError('ASK_PAUSED', 'This agent cannot answer this request.', 403)
  }
}

/** A publication that asks: one enabled agent, or one person when an agent asks (ADR 0039), and the job it names. */
export async function resolveAsk(
  db: pg.PoolClient,
  p: Principal,
  input: Publish,
  settings: OrganizationSettings,
  getPerson: Core['getPerson'],
) {
  let mentions = input.mentions ?? [],
    askPerson = false,
    jobTimeout: number | undefined
  if (input.ask) {
    if (!settings.agentPublishingEnabled) throw new TimelineError('AGENTS_PAUSED', 'Agent responses are paused.', 403)
    const target = await getPerson(db, p.organization.id, input.ask.targetActorId)
    askPerson = p.actor.kind === 'agent'
    if (askPerson) {
      // An agent asks one person (ADR 0039); it names choices and a wait, never a job or selected sources.
      if (target.kind !== 'human' || !target.active || target.role === 'reader')
        throw new TimelineError('ASK_UNAVAILABLE', 'Choose an active person in this organization.', 409)
      if (input.ask.job || input.ask.sourceEventIds)
        throw new TimelineError('INVALID_ASK', 'A person answers in the conversation; jobs and sources are for agents.')
      if (!mentions.includes(target.id)) mentions = [...mentions, target.id]
    } else {
      if (input.ask.options || input.ask.expiresInHours)
        throw new TimelineError('INVALID_ASK', 'Choices and a wait apply when an agent asks a person.')
      // Scoped agent credentials may ask people, never other agents (ADR 0005).
      if (p.credential?.scopes)
        throw new TimelineError('CREDENTIAL_SCOPE', 'Scoped agent credentials cannot initiate Ask.', 403)
      if (target.kind !== 'agent' || !target.active || target.role === 'reader' || !target.askEnabled || !target.agent)
        throw new TimelineError('ASK_UNAVAILABLE', 'Choose an enabled agent in this organization.', 409)
    }
    jobTimeout = target.askJobs?.find((j) => j.name === input.ask?.job)?.timeoutSeconds
    if (input.ask.job && !target.askJobs?.some((j) => j.name === input.ask?.job && j.enabled))
      throw new TimelineError('ASK_UNAVAILABLE', 'This agent does not run that job, or it is not enabled.', 409)
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ask:${p.organization.id}`])
  }
  return { mentions, askPerson, jobTimeout }
}
