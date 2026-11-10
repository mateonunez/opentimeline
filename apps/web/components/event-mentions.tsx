import type { Person, TimelineEvent } from '@opentimeline/events'
import { routes } from '@/lib/routes'
export function EventMentions({ event, people }: { event: TimelineEvent; people: Person[] }) {
  // The person an agent asked is already named by the Ask itself ("… is waiting for your answer").
  const mentions = (event.mentions ?? []).filter((id) => id !== event.ask?.targetActorId)
  if (!mentions.length) return null
  return (
    <div className="event-mentions">
      <span>Mentioned</span>
      {mentions.map((id) => {
        const person = people.find((p) => p.id === id)
        return person ? (
          <a
            key={id}
            title={
              person.agent ? `${person.agent.instance} · Operated by ${person.agent.responsible.name}` : person.name
            }
            href={routes.profile(person.id)}
          >
            @{person.username ?? person.name}
            {person.agent && <small> · {person.agent.instance}</small>}
          </a>
        ) : (
          <span key={id}>Organization member</span>
        )
      })}
    </div>
  )
}
