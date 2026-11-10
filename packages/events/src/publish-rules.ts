import { TimelineError } from './result.ts'
import {
  contentIssue,
  deploymentTier,
  findLeaks,
  leakMessage,
  originIssue,
  type Principal,
  type Publish,
  publicationTexts,
  refusedLeaks,
} from './schema.ts'

/**
 * What a publication must satisfy before any database work: who may publish what, the content contract, the leak
 * guard (ADR 0034), source snapshots, presentation and corrections. Throws the first refusal as a TimelineError.
 */
export function checkPublication(p: Principal, input: Publish) {
  if (
    input.activity &&
    (p.actor.kind !== 'agent' ||
      !input.activity.sessionId.trim() ||
      !input.activity.summary.trim() ||
      input.origin ||
      input.supersedesId ||
      input.ask ||
      input.kind === 'question')
  )
    throw new TimelineError(
      'INVALID_ACTIVITY',
      'Session updates need an attributed agent, a meaningful change and a post or reply. Use Ask for requested answers.',
    )
  // An Ask is a new reply, or a new root question that starts its own story (ADR 0048).
  if (
    input.ask &&
    (input.origin ||
      input.supersedesId ||
      !(input.kind === 'reply' ? input.parentId : input.kind === 'question' && !input.parentId))
  )
    throw new TimelineError('INVALID_ASK', 'Ask one agent, or one person, by publishing a new reply or a new question.')
  if (p.actor.kind === 'agent' && !p.actor.agent)
    throw new TimelineError(
      'AGENT_IDENTITY_REQUIRED',
      'Ask an administrator to link a responsible person and this agent instance before publishing.',
    )
  if ((input.kind === 'reply') !== Boolean(input.parentId))
    throw new TimelineError('INVALID_PARENT', 'Only replies require a parentId.')
  const issue = contentIssue(input.content)
  if (issue) throw new TimelineError(issue.code, issue.message)
  // Leak guard (ADR 0034): agents never publish secrets; a hosted Timeline refuses them from anyone.
  const leaks = refusedLeaks(
    findLeaks(publicationTexts(input)),
    deploymentTier(),
    p.actor.kind === 'agent' ? 'agent' : 'human',
  )
  if (leaks.length) throw new TimelineError('LEAK_GUARD', leakMessage(leaks))
  if (input.origin) {
    const issue = originIssue(input.origin)
    if (issue) throw new TimelineError('INVALID_ORIGIN', issue)
    if (input.kind !== 'post')
      throw new TimelineError('INVALID_ORIGIN', 'Imported source snapshots must be root posts.')
  }
  if (input.presentation && Object.values(input.presentation).some((v) => typeof v === 'string' && !v.trim()))
    throw new TimelineError('INVALID_PRESENTATION', 'Give the title and summary meaningful text.')
  if (input.presentation?.previewBlock !== undefined && !input.content[input.presentation.previewBlock])
    throw new TimelineError('INVALID_PRESENTATION', 'Choose an existing content block for the preview.')
  if (input.supersedesId && !input.origin && (!input.correctionReason?.trim() || input.kind === 'reply'))
    throw new TimelineError('INVALID_CORRECTION', 'Root corrections need an explicit reason.')
  if (input.correctionReason && !input.supersedesId)
    throw new TimelineError('INVALID_CORRECTION', 'A correction must identify the earlier post.')
}
