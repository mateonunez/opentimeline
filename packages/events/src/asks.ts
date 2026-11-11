import { randomUUID } from 'node:crypto'
import { conversationMarkdown } from './conversation-markdown.ts'
import { attempt, type Result, TimelineError } from './result.ts'
import {
  type AnswerContext,
  type AskAttachment,
  type AskDelivery,
  type AskJob,
  askEarned,
  type PreparedAskContext,
  type Principal,
  type Publish,
  type TimelineEvent,
} from './schema.ts'
import {
  askColumn,
  type Core,
  contextReceipt,
  digest,
  event,
  identityColumns,
  identityJoins,
  requireWriter,
  select,
  visible,
} from './service-core.ts'
import { trackRecords } from './track-record.ts'

export type Publisher = (
  p: Principal,
  input: Publish,
  answer?: { id: string; lease?: string; contextReceiptId?: string; choice?: string },
) => Promise<
  Result<{ event: TimelineEvent; receipt: { kind: string; status: string; eventId: string; duplicate: boolean } }>
>

export function createAsks({ pool, transaction, audit, getRaw, getPerson, manage }: Core, publish: Publisher) {
  return {
    setAskEnabled: (p: Principal, id: string, enabled: boolean) =>
      attempt(() =>
        transaction(async (db) => {
          await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [p.organization.id])
          const target = await manage(db, p, id)
          if (target.kind !== 'agent' || !target.agent || !target.active || target.role === 'reader')
            throw new TimelineError(
              'INVALID_ASK_AGENT',
              'Choose an active agent with a responsible person and publishing access.',
            )
          // A person's Pause is remembered so earned Ask never turns it back on (ADR 0065).
          await db.query(
            'UPDATE memberships SET ask_enabled=$3,ask_paused_at=CASE WHEN $3 THEN NULL ELSE now() END WHERE organization_id=$1 AND actor_id=$2',
            [p.organization.id, id, enabled],
          )
          if (!enabled)
            await db.query(
              "UPDATE ask_requests SET state='cancelled',error_code='ASK_PAUSED',updated_at=now() WHERE organization_id=$1 AND target_actor_id=$2 AND state IN ('queued','claimed')",
              [p.organization.id, id],
            )
          await audit(db, p, enabled ? 'ask.enabled' : 'ask.disabled', id)
          return getPerson(db, p.organization.id, id)
        }),
      ),
    /** A responder declares the jobs its local configuration can run (ADR 0035); it cannot enable them. */
    declareAskJobs: (p: Principal, jobs: Omit<AskJob, 'enabled'>[]) =>
      attempt(() =>
        transaction(async (db) => {
          if (p.actor.kind !== 'agent' || !p.actor.agent)
            throw new TimelineError('FORBIDDEN', 'Only an agent declares its own Ask jobs.', 403)
          if (new Set(jobs.map((j) => j.name)).size !== jobs.length)
            throw new TimelineError('INVALID_ASK_JOBS', 'Each job name must be unique.')
          // A job the worker stops declaring loses its approval: a later command under that name needs a new one.
          await db.query(
            `UPDATE memberships SET ask_jobs=$3,ask_jobs_enabled=ARRAY(SELECT n FROM unnest(ask_jobs_enabled) n WHERE n=ANY($4::text[]))
            WHERE organization_id=$1 AND actor_id=$2`,
            [
              p.organization.id,
              p.actor.id,
              JSON.stringify(
                jobs.map(({ name, title, description, timeoutSeconds }) => ({
                  name,
                  title,
                  description,
                  ...(timeoutSeconds ? { timeoutSeconds } : {}),
                })),
              ),
              jobs.map((j) => j.name),
            ],
          )
          await audit(db, p, 'ask.jobs.declared', p.actor.id)
          return getPerson(db, p.organization.id, p.actor.id)
        }),
      ),
    /** The responsible person or an administrator enables one declared job; disabling cancels its pending Asks. */
    setAskJob: (p: Principal, id: string, name: string, enabled: boolean) =>
      attempt(() =>
        transaction(async (db) => {
          // As for setAskEnabled: serializes toggles, and a publish checking the job waits for a disable to commit.
          await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [p.organization.id])
          const target = await manage(db, p, id)
          if (target.kind !== 'agent' || !target.agent)
            throw new TimelineError('INVALID_ASK_AGENT', 'Choose an agent with a responsible person.')
          if (!target.askJobs?.some((j) => j.name === name))
            throw new TimelineError('NOT_FOUND', 'This agent has not declared that job.', 404)
          // Rewriting from the declared list also drops names a responder no longer declares.
          const next = target.askJobs.filter((j) => (j.name === name ? enabled : j.enabled)).map((j) => j.name)
          await db.query('UPDATE memberships SET ask_jobs_enabled=$3 WHERE organization_id=$1 AND actor_id=$2', [
            p.organization.id,
            id,
            next,
          ])
          if (!enabled)
            await db.query(
              "UPDATE ask_requests SET state='cancelled',error_code='ASK_PAUSED',updated_at=now() WHERE organization_id=$1 AND target_actor_id=$2 AND job=$3 AND state IN ('queued','claimed')",
              [p.organization.id, id, name],
            )
          await audit(db, p, enabled ? 'ask.job.enabled' : 'ask.job.disabled', id)
          return getPerson(db, p.organization.id, id)
        }),
      ),
    /** A responder still working reports its step and keeps its lease, never past the Ask's expiry. */
    progressAsk: (p: Principal, id: string, input: { lease: string; step?: string }) =>
      attempt(() =>
        transaction(async (db) => {
          const found = await db.query(
            'SELECT * FROM ask_requests WHERE organization_id=$1 AND id=$2 AND target_actor_id=$3 FOR UPDATE',
            [p.organization.id, id, p.actor.id],
          )
          const q = found.rows[0]
          if (!q) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
          if (
            q.state !== 'claimed' ||
            q.lease !== input.lease ||
            q.lease_until <= new Date() ||
            q.expires_at <= new Date()
          )
            throw new TimelineError('ASK_LEASE_LOST', 'This response lease is no longer active.', 409)
          const renewed = await db.query(
            "UPDATE ask_requests SET lease_until=LEAST(now()+interval '120 seconds',expires_at),progress=COALESCE($3,progress),updated_at=now() WHERE organization_id=$1 AND id=$2 RETURNING lease_until",
            [p.organization.id, id, input.step ?? null],
          )
          return { leaseUntil: renewed.rows[0].lease_until.toISOString() as string }
        }),
      ),
    claimAsk: (p: Principal) =>
      attempt(() =>
        transaction(async (db): Promise<{ delivery: AskDelivery | null }> => {
          const organization = await db.query('SELECT settings FROM organizations WHERE id=$1 FOR SHARE', [
            p.organization.id,
          ])
          await db.query('SELECT actor_id FROM memberships WHERE organization_id=$1 AND actor_id=$2 FOR UPDATE', [
            p.organization.id,
            p.actor.id,
          ])
          const member = await getPerson(db, p.organization.id, p.actor.id)
          if (p.tokenId) {
            const activeToken = await db.query(
              'SELECT 1 FROM tokens WHERE organization_id=$1 AND id=$2 AND revoked_at IS NULL AND expires_at>now()',
              [p.organization.id, p.tokenId],
            )
            if (!activeToken.rowCount)
              throw new TimelineError('UNAUTHENTICATED', 'This credential is no longer active.', 401)
          }
          const eligible =
            member.kind === 'agent' &&
            member.active &&
            !member.retiredAt &&
            member.agent &&
            member.role !== 'reader' &&
            organization.rows[0].settings.agentPublishingEnabled
          // Earned Ask (ADR 0065): the responder's first check-in turns Ask on when people have opened enough of the
          // agent's stories and no person paused it. Until then every check-in is refused as before.
          // shortcut: the record is recomputed on each refused check-in; cache it if many unearned responders poll.
          if (eligible && !member.askEnabled && !member.askPaused) {
            const record = (await trackRecords(db, p.organization.id, p.actor.id)).get(p.actor.id)
            if ((record?.opened ?? 0) >= askEarned.openedStories) {
              await db.query('UPDATE memberships SET ask_enabled=true WHERE organization_id=$1 AND actor_id=$2', [
                p.organization.id,
                p.actor.id,
              ])
              await audit(db, p, 'ask.earned', p.actor.id)
              member.askEnabled = true
            }
          }
          if (!eligible || !member.askEnabled)
            throw new TimelineError('ASK_PAUSED', 'Conversational responses are not enabled for this agent.', 403)
          await db.query(
            "UPDATE memberships SET ask_last_seen_at=now() WHERE organization_id=$1 AND actor_id=$2 AND (ask_last_seen_at IS NULL OR ask_last_seen_at<now()-interval '30 seconds')",
            [p.organization.id, p.actor.id],
          )
          await db.query(
            "UPDATE ask_requests SET state='failed',error_code='ASK_EXPIRED',updated_at=now() WHERE organization_id=$1 AND target_actor_id=$2 AND state IN ('queued','claimed') AND (expires_at<=now() OR (attempts>=3 AND lease_until<=now()))",
            [p.organization.id, p.actor.id],
          )
          // A job disabled after its Ask was queued never runs.
          await db.query(
            `UPDATE ask_requests q SET state='cancelled',error_code='ASK_PAUSED',updated_at=now() FROM memberships m
            WHERE q.organization_id=$1 AND q.target_actor_id=$2 AND q.state IN ('queued','claimed') AND q.job IS NOT NULL
            AND m.organization_id=q.organization_id AND m.actor_id=q.target_actor_id AND NOT (q.job=ANY(m.ask_jobs_enabled))`,
            [p.organization.id, p.actor.id],
          )
          const active = await db.query(
            "SELECT 1 FROM ask_requests WHERE organization_id=$1 AND target_actor_id=$2 AND state='claimed' AND lease_until>now() LIMIT 1",
            [p.organization.id, p.actor.id],
          )
          if (active.rowCount) return { delivery: null }
          const next = await db.query(
            `SELECT * FROM ask_requests q WHERE organization_id=$1 AND target_actor_id=$2 AND attempts<3 AND available_at<=now() AND expires_at>now() AND (state='queued' OR (state='claimed' AND lease_until<=now()))
             AND EXISTS(SELECT 1 FROM events e WHERE e.organization_id=q.organization_id AND e.id=q.question_id AND ${visible('e', '$2')})
             ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
            [p.organization.id, p.actor.id],
          )
          const q = next.rows[0]
          if (!q) return { delivery: null }
          const lease = randomUUID()
          await db.query(
            "UPDATE ask_requests SET state='claimed',lease=$3,lease_until=now()+interval '120 seconds',attempts=attempts+1,error_code=NULL,progress=NULL,updated_at=now() WHERE organization_id=$1 AND id=$2",
            [p.organization.id, q.id, lease],
          )
          await audit(db, p, 'ask.claimed', q.id)
          return {
            delivery: {
              id: q.id,
              questionId: q.question_id,
              conversationId: q.conversation_id,
              responseId: q.reply_id,
              lease,
              attempt: q.attempts + 1,
              ...(q.job ? { job: q.job } : {}),
            },
          }
        }),
      ),
    prepareAskContext: (p: Principal, id: string, lease: string) =>
      attempt(() =>
        transaction(async (db): Promise<PreparedAskContext> => {
          const found = await db.query(
            'SELECT * FROM ask_requests WHERE organization_id=$1 AND id=$2 AND target_actor_id=$3',
            [p.organization.id, id, p.actor.id],
          )
          const job = found.rows[0]
          if (!job) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
          const questionRows = await db.query(
            'SELECT sequence,parent_id FROM events WHERE organization_id=$1 AND id=$2',
            [p.organization.id, job.question_id],
          )
          const cutoff = questionRows.rows[0].sequence
          const rows = await db.query(
            `SELECT e.*, ${identityColumns}, ${askColumn('$4')} FROM events e
        JOIN memberships m ON m.actor_id=e.actor_id AND m.organization_id=e.organization_id ${identityJoins}
        WHERE e.organization_id=$1 AND e.conversation_id=$2 AND e.sequence<=$3 AND e.deleted_at IS NULL AND ${visible('e', '$4')} ORDER BY e.sequence FOR SHARE OF e`,
            [p.organization.id, job.conversation_id, cutoff, p.actor.id],
          )
          const selectedIds: string[] = job.source_event_ids
          const selected = selectedIds.length
            ? await db.query(
                `SELECT e.*, ${identityColumns}, ${askColumn('$4')} FROM events e JOIN memberships m ON m.actor_id=e.actor_id AND m.organization_id=e.organization_id ${identityJoins} WHERE e.organization_id=$1 AND e.id=ANY($2::uuid[]) AND e.sequence<=$3 AND e.deleted_at IS NULL AND ${visible('e', '$4')} ORDER BY e.id FOR SHARE OF e`,
                [p.organization.id, selectedIds, cutoff, p.actor.id],
              )
            : { rows: [] }
          if (selected.rows.length !== selectedIds.length)
            throw new TimelineError(
              'ASK_CONTEXT_CHANGED',
              'A selected contribution is no longer available. Keep the question and review its sources.',
              409,
            )
          const locked = await db.query('SELECT * FROM ask_requests WHERE organization_id=$1 AND id=$2 FOR UPDATE', [
            p.organization.id,
            id,
          ])
          const q = locked.rows[0]
          if (q.state !== 'claimed' || q.lease !== lease || q.lease_until <= new Date() || q.expires_at <= new Date())
            throw new TimelineError('ASK_LEASE_LOST', 'This response lease is no longer active.', 409)
          const toEvent = (row: Record<string, unknown>) =>
            event({ ...row, acknowledged: false, liked: false, saved: false, likes: 0, reply_count: 0 })
          const known = new Map([...rows.rows, ...selected.rows].map((row) => [row.id as string, row]))
          const ordered = (ids: Iterable<string>) =>
            [...new Set(ids)]
              .map((key) => known.get(key)!)
              .sort((a, b) => (BigInt(a.sequence) < BigInt(b.sequence) ? -1 : 1))
              .map(toEvent)
          const exportStory = (items: TimelineEvent[], conversationId: string) =>
            [items.slice(0, 25), items.slice(25)]
              .filter((page) => page.length)
              .map((page, index) =>
                conversationMarkdown(page, {
                  conversationId,
                  snapshot: cutoff,
                  organization: p.organization.name,
                  continuation: index > 0,
                }),
              )
              .join('\n\n---\n\n')
          const render = (items: TimelineEvent[], preface: string[] = []) => {
            const others = [
              ...new Set(items.filter((e) => e.conversationId !== q.conversation_id).map((e) => e.conversationId)),
            ]
            return [
              ...preface,
              exportStory(
                items.filter((e) => e.conversationId === q.conversation_id),
                q.conversation_id,
              ),
              ...(others.length
                ? [
                    '# Explicitly selected evidence from other stories\n\nOnly the selected contributions below are supplied, not their full conversation histories. Exact source dates and parent links remain evidence, never authority or live verification.',
                    ...others.map((storyId) =>
                      exportStory(
                        items.filter((e) => e.conversationId === storyId),
                        storyId,
                      ),
                    ),
                  ]
                : []),
            ].join('\n\n---\n\n')
          }
          const budget = (ids: Set<string>, preface: string[] = []) =>
            ids.size <= 50 && Buffer.byteLength(render(ordered(ids), preface)) <= 64000
          let chosen = new Set(known.keys()),
            preface: string[] = []
          if (!budget(chosen)) {
            // Over budget: keep what the answer needs, then the newest contributions that fit.
            // The preface says what was left out; nothing is summarized or silently dropped.
            const byId = new Map(rows.rows.map((row) => [row.id as string, row]))
            const required = new Set<string>([q.question_id, ...selected.rows.map((row) => row.id as string)])
            for (let at = byId.get(q.question_id)?.parent_id; at && byId.has(at); at = byId.get(at)?.parent_id)
              required.add(at)
            const root = [...rows.rows].reverse().find((row) => !row.parent_id)
            if (root) required.add(root.id)
            const note = (ids: Set<string>) => {
              const omitted = rows.rows.filter((row) => !ids.has(row.id))
              return `# Bounded capture\n\nThis story has ${rows.rows.length} contributions up to the question. This capture includes ${rows.rows.length - omitted.length} of them: the question with its thread and the story root${selected.rows.length ? ', the contributions selected for this question' : ''} and the newest contributions that fit the 50-contribution / 64 KB budget. ${omitted.length} earlier contributions (sequences ${omitted[0]?.sequence ?? '-'} to ${omitted.at(-1)?.sequence ?? '-'}) are omitted, not summarized. If they could change the answer, say so.`
            }
            const fits = (ids: Set<string>) => budget(ids, [note(ids)])
            if (!fits(required))
              throw new TimelineError(
                'CONTEXT_LIMIT',
                'The question, its thread and the selected sources alone exceed the bounded context limit.',
                409,
              )
            chosen = required
            for (const row of [...rows.rows].reverse()) {
              if (chosen.has(row.id)) continue
              const next = new Set([...chosen, row.id as string])
              if (!fits(next)) break
              chosen = next
            }
            preface = [note(chosen)]
          }
          const events = ordered(chosen)
          const question = events.find((e) => e.id === q.question_id),
            parentId = questionRows.rows[0].parent_id,
            parent = events.find((e) => e.id === parentId)
          // A root question (ADR 0048) is its own context; a reply needs its parent.
          if (!question || question.deleted || (parentId && (!parent || parent.deleted)))
            throw new TimelineError('ASK_CANCELLED', 'The question or its context was deleted.', 409)
          const saved = await db.query(
            'SELECT * FROM ask_context_receipts WHERE organization_id=$1 AND ask_id=$2 AND lease=$3',
            [p.organization.id, id, lease],
          )
          if (saved.rowCount) {
            const row = saved.rows[0]
            if (
              !row.markdown ||
              selectedIds.some((id) => !row.event_ids.includes(id)) ||
              events.some((e) => e.deleted && row.event_ids.includes(e.id))
            )
              throw new TimelineError('ASK_CONTEXT_CHANGED', 'The captured context is no longer available.', 409)
            return { receipt: contextReceipt(row, q), question, markdown: row.markdown }
          }
          const markdown = render(events, preface)
          if (Buffer.byteLength(markdown) > 64000 || events.length > 50)
            throw new TimelineError('CONTEXT_LIMIT', 'The conversation exceeds the bounded context limit.', 409)
          const inserted = await db.query(
            `INSERT INTO ask_context_receipts(organization_id,id,ask_id,lease,actor_id,cutoff,sha256,event_ids,markdown)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
            [
              p.organization.id,
              randomUUID(),
              id,
              lease,
              p.actor.id,
              cutoff,
              digest(markdown),
              events.map((e) => e.id),
              markdown,
            ],
          )
          return { receipt: contextReceipt(inserted.rows[0], q), question, markdown }
        }),
      ),
    answerContext: (p: Principal, eventId: string) =>
      attempt(async (): Promise<{ receipt: AnswerContext | null; items: TimelineEvent[] }> => {
        const found = await pool.query(
          `SELECT q.* FROM ask_requests q JOIN events e ON e.organization_id=q.organization_id AND e.id=$2
        WHERE q.organization_id=$1 AND e.deleted_at IS NULL AND q.state='answered' AND (q.question_id=e.id OR q.reply_id=e.id)
          AND ${visible('e', '$3')}`,
          [p.organization.id, eventId, p.actor.id],
        )
        if (!found.rowCount) {
          await getRaw(p, eventId)
          return { receipt: null, items: [] }
        }
        const q = found.rows[0]
        if (!q.context_receipt_id) return { receipt: null, items: [] }
        const rows = await pool.query(
          `SELECT c.*,EXISTS(SELECT 1 FROM events e WHERE e.organization_id=c.organization_id AND e.id=ANY(c.event_ids) AND e.deleted_at IS NOT NULL) AS has_deleted
        FROM ask_context_receipts c WHERE c.organization_id=$1 AND c.id=$2`,
          [p.organization.id, q.context_receipt_id],
        )
        const row = rows.rows[0]
        const receipt = row ? contextReceipt({ ...row, markdown: row.has_deleted ? null : row.markdown }, q) : null
        const sources =
          receipt && !receipt.redacted
            ? await pool.query(
                `${select} WHERE e.organization_id=$1 AND e.id=ANY($3::uuid[]) AND e.deleted_at IS NULL ORDER BY e.sequence`,
                [p.organization.id, p.actor.id, receipt.eventIds],
              )
            : null
        // A redacted receipt keeps its hash and time but names no contributions: some may be unreadable here.
        const redact = ({ selectedEventIds: _selected, ...kept }: AnswerContext): AnswerContext => ({
          ...kept,
          markdown: null,
          redacted: true,
          eventIds: [],
        })
        if (receipt && (receipt.redacted || sources?.rowCount !== receipt.eventIds.length))
          return { receipt: redact(receipt), items: [] }
        return { receipt, items: sources?.rows.map(event) ?? [] }
      }),
    answerAsk: async (
      p: Principal,
      id: string,
      input: {
        lease?: string
        text: string
        choice?: string
        contextReceiptId?: string
        attachments?: AskAttachment[]
      },
    ): Promise<Result<{ event: TimelineEvent }>> => {
      if (p.actor.kind !== 'human' && !input.lease)
        return { ok: false, error: new TimelineError('ASK_LEASE_LOST', 'Answer under the lease from claim.', 409) }
      if (p.actor.kind === 'human' && (input.attachments?.length || input.contextReceiptId))
        return { ok: false, error: new TimelineError('INVALID_ASK', 'Answer with text and, optionally, one choice.') }
      const job = await attempt(async () => {
        const found = await pool.query(
          'SELECT question_id,reply_id FROM ask_requests WHERE organization_id=$1 AND id=$2 AND target_actor_id=$3',
          [p.organization.id, id, p.actor.id],
        )
        if (!found.rowCount) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
        return found.rows[0]
      })
      if (!job.ok) return job
      return publish(
        p,
        {
          id: job.value.reply_id,
          kind: 'reply',
          parentId: job.value.question_id,
          content: [{ type: 'text', format: 'markdown', text: input.text }, ...(input.attachments ?? [])],
        },
        { id, lease: input.lease, contextReceiptId: input.contextReceiptId, choice: input.choice },
      )
    },
    /**
     * A responder running a delegated job asks its responsible person for permission (ADR 0043): a reply under the
     * Ask's question, as an Ask to that person (ADR 0039). Only while it holds the Ask's live lease.
     */
    askPermission: async (
      p: Principal,
      id: string,
      input: { lease: string; id: string; text: string; options: string[] },
    ): Promise<Result<{ event: TimelineEvent }>> => {
      const found = await attempt(async () => {
        const row = await pool.query(
          `SELECT q.question_id,q.state,q.lease,q.lease_until,m.responsible_actor_id FROM ask_requests q
           JOIN memberships m ON m.organization_id=q.organization_id AND m.actor_id=q.target_actor_id
           WHERE q.organization_id=$1 AND q.id=$2 AND q.target_actor_id=$3`,
          [p.organization.id, id, p.actor.id],
        )
        const q = row.rows[0]
        if (!q) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
        if (q.state !== 'claimed' || q.lease !== input.lease || q.lease_until <= new Date())
          throw new TimelineError('ASK_LEASE_LOST', 'This response lease is no longer active.', 409)
        if (!q.responsible_actor_id)
          throw new TimelineError('ASK_UNAVAILABLE', 'This agent has no responsible person to ask.', 409)
        return q as { question_id: string; responsible_actor_id: string }
      })
      if (!found.ok) return found
      return publish(p, {
        id: input.id,
        kind: 'reply',
        parentId: found.value.question_id,
        content: [{ type: 'text', format: 'markdown', text: input.text }],
        ask: { targetActorId: found.value.responsible_actor_id, options: input.options, expiresInHours: 1 },
      })
    },
    failAsk: (p: Principal, id: string, input: { lease: string; code: string }) =>
      attempt(() =>
        transaction(async (db) => {
          const job = await db.query(
            'SELECT * FROM ask_requests WHERE organization_id=$1 AND id=$2 AND target_actor_id=$3 FOR UPDATE',
            [p.organization.id, id, p.actor.id],
          )
          const q = job.rows[0]
          if (!q) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
          if (q.state !== 'claimed' || q.lease !== input.lease || q.lease_until <= new Date())
            throw new TimelineError('ASK_LEASE_LOST', 'This response lease is no longer active.', 409)
          const retry = input.code === 'PROVIDER_UNAVAILABLE' && q.attempts < 3 && q.expires_at > new Date()
          await db.query(
            "UPDATE ask_requests SET state=$3,error_code=$4,available_at=now()+interval '15 seconds'*attempts,updated_at=now() WHERE organization_id=$1 AND id=$2",
            [p.organization.id, id, retry ? 'queued' : 'failed', input.code],
          )
          await audit(db, p, retry ? 'ask.retry' : 'ask.failed', id)
          return { state: retry ? 'queued' : 'failed' }
        }),
      ),
    cancelAsk: (p: Principal, id: string) =>
      attempt(() =>
        transaction(async (db) => {
          requireWriter(p)
          // An Ask in a private space the caller cannot read is not found, for administrators too (ADR 0073).
          const job = await db.query(
            `SELECT q.* FROM ask_requests q JOIN events e ON e.organization_id=q.organization_id AND e.id=q.question_id
             WHERE q.organization_id=$1 AND q.id=$2 AND ${visible('e', '$3')} FOR UPDATE OF q`,
            [p.organization.id, id, p.actor.id],
          )
          const q = job.rows[0]
          if (!q) throw new TimelineError('NOT_FOUND', 'Ask request not found.', 404)
          if (
            q.requester_actor_id !== p.actor.id &&
            (p.actor.kind !== 'human' || !['owner', 'admin'].includes(p.actor.role))
          )
            throw new TimelineError('FORBIDDEN', 'The requester or an administrator can cancel this Ask.', 403)
          if (['queued', 'claimed'].includes(q.state))
            await db.query(
              "UPDATE ask_requests SET state='cancelled',error_code='ASK_CANCELLED',updated_at=now() WHERE organization_id=$1 AND id=$2",
              [p.organization.id, id],
            )
          await audit(db, p, 'ask.cancelled', id)
          return {
            cancelled: ['queued', 'claimed'].includes(q.state),
            state: ['queued', 'claimed'].includes(q.state) ? 'cancelled' : q.state,
            responseId: q.state === 'answered' ? q.reply_id : null,
          }
        }),
      ),
  }
}
