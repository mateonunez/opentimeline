'use client'
import type { Person, Principal, TimelineEvent } from '@opentimeline/events'
import { askTarget, canAnswerAsk } from '@/lib/ask-target'
import { EventComposer } from './event-composer'

/** One reply composer per conversation; Ask is a toggle inside it, preselected when continuing an agent's answer. */
export function ConversationComposer({
  event,
  parent,
  people,
  principal,
  onPublished,
}: {
  event: TimelineEvent
  parent?: TimelineEvent | null
  people: Person[]
  principal: Principal
  onPublished: (event: TimelineEvent) => void
}) {
  const asks = principal.actor.kind === 'human' && principal.actor.role !== 'reader'
  const targets = asks ? people.filter(canAnswerAsk) : []
  return (
    <EventComposer
      organization={principal.organization}
      actorId={principal.actor.id}
      actorName={principal.actor.name}
      actorKind={principal.actor.kind}
      parentId={event.id}
      people={people}
      askTargets={targets}
      replyToSession={Boolean(targets.length && event.actor.kind === 'agent' && event.activity)}
      // Session updates and Ask responders have different context, so start with a plain reply.
      defaultAskId={asks && !event.activity ? askTarget(event, people, parent)?.id : undefined}
      onPublished={onPublished}
    />
  )
}
