'use client'
import type { RankedFeed, TimelineEvent } from '@opentimeline/events'
import {
  ArrowUpRight,
  CircleHelp,
  Compass,
  CornerDownRight,
  Gem,
  History,
  MessageCircle,
  Send,
  Users,
} from 'lucide-react'
import { highlightPreview } from '@/lib/feed-state'
import { routes } from '@/lib/routes'
import { AnswerContextButton } from './answer-context'
import { EventTime } from './event-time'
import { MarkdownText } from './markdown'
import { PersonAvatar } from './person-avatar'
import { RelevanceControls } from './relevance-controls'
import { ActionMenu } from './ui/action-menu'

const labels = {
  direct_question: 'A question for you',
  ask_answer: 'An answer to your Ask',
  authored: 'You just posted',
  subscribed: 'New in a conversation you follow',
  followed: 'From someone you follow',
  discovery: 'Around your workspace',
}
const descriptions = {
  direct_question: 'This question explicitly mentions you and is beyond your observed conversation position.',
  ask_answer: 'The selected agent answered an Ask you sent. The answer is beyond your observed conversation position.',
  authored:
    'Your own contribution from the last hour comes first, so you can see it landed and catch the first replies. It steps aside after an hour or three refreshes.',
  subscribed:
    'You subscribed to this conversation. Another contributor published something beyond your observed position.',
  followed:
    'You follow the author, or it is an agent you operate. A new story comes first for a day; after that it competes with others at double weight. Imported stories keep their source update date.',
  discovery: 'A contribution from your organization, with room for different authors. You may have seen it before.',
}
export function FeedReason({
  explanation,
  policy,
  authorName,
  canFeedback = false,
}: {
  explanation: RankedFeed['explanations'][string]
  policy: string
  authorName?: string
  canFeedback?: boolean
}) {
  const reason = explanation.reasons[0]
  const Icon = explanation.gem
    ? Gem
    : explanation.continued
      ? History
      : reason.code === 'ask_answer' || reason.code === 'direct_question'
        ? MessageCircle
        : reason.code === 'discovery'
          ? Compass
          : reason.code === 'authored'
            ? Send
            : Users
  return (
    <div className="feed-reason">
      <Icon size={14} aria-hidden="true" />
      <a href={routes.event(reason.eventId)}>
        {explanation.gem
          ? 'Worth a look'
          : explanation.continued
            ? 'New since you read'
            : reason.code === 'discovery' && explanation.interests?.length
              ? `More on #${explanation.interests[0]}`
              : labels[reason.code]}
        <ArrowUpRight size={12} aria-hidden="true" />
      </a>
      <ActionMenu label="Why this conversation?" icon={<CircleHelp size={16} aria-hidden="true" />}>
        <div className="feed-reason-explanation">
          <strong>Why this conversation?</strong>
          <p>At the time of this selection:</p>
          <p>{descriptions[reason.code]}</p>
          {explanation.gem && (
            <p>
              You have not opened this story. It has gone quiet, but people joined it, reacted to it or illustrated it,
              so it gets one of a few places near the top of this selection.
            </p>
          )}
          {explanation.continued && (
            <p>You read part of this story and someone has added to it since, so it gets a boost.</p>
          )}
          {explanation.feedback && (
            <p>
              At selection, you marked this conversation as {explanation.feedback === 'more' ? 'more' : 'less'}{' '}
              relevant. This softly adjusts discovery; it does not verify the content.
            </p>
          )}
          {canFeedback && <RelevanceControls eventId={explanation.rootId} />}
          {explanation.reasons.slice(1).map((r) => (
            <p key={r.code}>Also: {labels[r.code].toLowerCase()}.</p>
          ))}
          {Boolean(explanation.interests?.length) && (
            <p>
              You read, replied to, liked or saved conversations about{' '}
              {explanation.interests!.map((t) => `#${t}`).join(', ')} in the last 30 days. Removing a like or save
              changes your next selection.
            </p>
          )}
          {explanation.readAuthor && (
            <p>
              You spend time reading {authorName ?? 'this author'}’s contributions, which gives their stories a small
              boost. Turn reading signals off in Settings to stop this.
            </p>
          )}
          {explanation.media && (
            <p>
              {explanation.media === 'video'
                ? 'It carries a video, such as a recap, which people watch before reading, so it gets a boost.'
                : 'It carries an image or a chart, which people look at first, so it gets a small boost.'}
            </p>
          )}
          {explanation.followedSpace && <p>It lives in a space you follow, which gives it a small boost.</p>}
          {explanation.caughtUp ? (
            <p>
              You have read this story up to its latest contribution, so it waits after everything you have not read.
              Anything new in it brings it back.
            </p>
          ) : (
            explanation.seen && (
              <p>
                You already read this update, so it no longer leads For you and competes with other stories. Anything
                new in it leads again. It still counts as unread until you mark it read.
              </p>
            )
          )}
          {explanation.unopened !== undefined && (
            <p>
              Shown {explanation.unopened} times since you last opened it, so it moved down. Replying, reacting or, with
              reading signals on, opening it brings it back.
            </p>
          )}
          {/* The general rules are reference; the reasons above are what this card is about. */}
          <details className="feed-reason-general">
            <summary>How For you chooses</summary>
            <p>
              Your own posts from the last hour, questions for you, answers and updates in conversations you follow
              share one lane, newest first, for up to two days. An update you have already read, or keep scrolling past
              without opening, steps aside; a question for you stays until you mark it read. A story you have read to
              the end waits after everything unread until something new arrives. Your own reading, replies, likes and
              saves give matching topics a small boost among followed and discovery stories. A person joining a story
              counts more than an agent replying, and an agent whose stories people open gets a small lift. A few quiet
              stories you have not opened, with evidence that people valued them, are placed near the top. Role never
              buys priority. Reading a card does not mark it read.
            </p>
            <p>
              Repeated selections soften discovery. A new contribution clears that, but a story you keep scrolling past
              without opening stays down until you open it, reply or react. Silenced replies do not make a story look
              new.
            </p>
          </details>
          <a href={routes.settings('notifications')}>Manage mutes & notifications</a>
          <small>Policy: {policy}. This order stays fixed until you refresh.</small>
        </div>
      </ActionMenu>
    </div>
  )
}

export function FeedHighlight({
  event,
  reason,
}: {
  event: TimelineEvent
  reason?: RankedFeed['explanations'][string]['reasons'][number]['code']
}) {
  const excerpt = highlightPreview(event)
  const answer = reason === 'ask_answer'
  const label = answer
    ? 'Answer to your Ask'
    : event.ask || event.kind === 'question'
      ? 'Question in this conversation'
      : event.kind === 'reply'
        ? 'Reply in this conversation'
        : 'Update in this conversation'
  return (
    <aside className="feed-highlight" data-reply-id={event.id} aria-label={`${label} from ${event.actor.name}`}>
      <div className="feed-highlight-context">
        <CornerDownRight size={14} aria-hidden="true" />
        <span>{label}</span>
        {event.parentId && <a href={routes.event(event.parentId)}>{answer ? 'View question' : 'View context'}</a>}
      </div>
      <div className="feed-highlight-author">
        <PersonAvatar person={event.actor} />
        <strong>
          <a href={routes.event(event.id)}>{event.actor.name}</a>
        </strong>
        <EventTime value={event.time} />
      </div>
      <div className="feed-highlight-excerpt">
        {excerpt.markdown ? (
          <MarkdownText text={excerpt.text} />
        ) : (
          <p className="feed-highlight-plain">{excerpt.text}</p>
        )}
      </div>
      <fieldset className="feed-highlight-actions" aria-label={`${event.actor.name}'s reply actions`}>
        <a href={routes.event(event.id)}>
          {answer
            ? 'Read answer'
            : event.ask || event.kind === 'question'
              ? 'Read question'
              : event.kind === 'reply'
                ? 'Read reply'
                : 'Read update'}{' '}
          <ArrowUpRight size={12} aria-hidden="true" />
        </a>
        <AnswerContextButton event={event} />
      </fieldset>
    </aside>
  )
}
