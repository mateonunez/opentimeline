'use client'
import type { Person } from '@opentimeline/events'
import { type ComponentProps, type RefObject, useEffect, useId, useState } from 'react'
import { contributorDescription } from '@/lib/compose-tools'
import { mentionAt, mentionMatches, mentionText } from '@/lib/mentions'
import { PersonAvatar } from './person-avatar'
import { Textarea } from './ui/input'

export function MentionTextarea({
  value,
  onChange,
  people,
  actorId,
  selected,
  onMention,
  inputRef,
  enabled,
  ...props
}: Omit<ComponentProps<'textarea'>, 'value' | 'onChange' | 'ref'> & {
  value: string
  onChange: (value: string) => void
  people: Person[]
  actorId: string
  selected: string[]
  onMention: (id: string) => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  enabled: boolean
}) {
  const listId = useId()
  const [query, setQuery] = useState<ReturnType<typeof mentionAt>>(null),
    [active, setActive] = useState(0)
  const matches = query
    ? mentionMatches(people, actorId, query.query).filter((p) => selected.includes(p.id) || selected.length < 20)
    : []
  const open = enabled && query !== null
  const activeId = matches[active]?.id
  useEffect(() => {
    if (open && activeId) document.getElementById(`${listId}-${activeId}`)?.scrollIntoView({ block: 'nearest' })
  }, [activeId, listId, open])
  function detect(field: HTMLTextAreaElement) {
    const next = enabled ? mentionAt(field.value, field.selectionStart, field.selectionEnd) : null
    // React can report selection again after ArrowDown; preserve the chosen identity while the query is unchanged.
    if (next?.start !== query?.start || next?.end !== query?.end || next?.query !== query?.query) setActive(0)
    setQuery(next)
  }
  function choose(person: Person) {
    if (!query) return
    const insert = `${mentionText(person)} `
    const next = value.slice(0, query.start) + insert + value.slice(query.end)
    if (next.length > (props.maxLength ?? 8000)) return
    onChange(next)
    onMention(person.id)
    setQuery(null)
    requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
      inputRef.current?.setSelectionRange(query.start + insert.length, query.start + insert.length)
    })
  }
  return (
    <div className="mention-input">
      <Textarea
        {...props}
        ref={inputRef}
        value={value}
        aria-autocomplete={enabled ? 'list' : undefined}
        aria-haspopup={enabled ? 'listbox' : undefined}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && matches[active] ? `${listId}-${matches[active].id}` : undefined}
        onChange={(e) => {
          onChange(e.target.value)
          detect(e.target)
        }}
        onSelect={(e) => detect(e.currentTarget)}
        onBlur={() => setQuery(null)}
        onKeyDown={(e) => {
          if (!open || e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setQuery(null)
          }
          if (matches.length && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault()
            setActive((old) => (old + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
          }
          if (e.key === 'Enter' && matches[active]) {
            e.preventDefault()
            choose(matches[active])
          }
        }}
      />
      {open && (
        <div className="mention-suggestions">
          <div className="mention-caption">
            Notify a contributor <span>↑ ↓ to choose · Esc to dismiss</span>
          </div>
          <div id={listId} role="listbox" tabIndex={-1} aria-label="Mention suggestions">
            {matches.map((p, i) => (
              <div
                key={p.id}
                id={`${listId}-${p.id}`}
                role="option"
                tabIndex={-1}
                aria-selected={active === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(p)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    choose(p)
                  }
                }}
              >
                <PersonAvatar person={p} />
                <span>
                  <strong>{p.name}</strong>
                  <small>
                    {p.username ? `@${p.username} · ` : ''}
                    {contributorDescription(p)}
                  </small>
                </span>
              </div>
            ))}
          </div>
          <p role="status">
            {matches.length
              ? 'Selecting a person notifies them. Use Ask to request an agent’s answer.'
              : selected.length >= 20
                ? 'You can notify up to 20 contributors.'
                : 'No matching contributors.'}
          </p>
        </div>
      )}
    </div>
  )
}
