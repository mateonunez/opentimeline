'use client'
import type { Preferences, Principal } from '@opentimeline/events'
import { Keyboard } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { type KeyboardLayout, type TriageAction, triageAction, triageHelp } from '@/lib/keyboard-triage'
import { routes } from '@/lib/routes'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'

// Feed cards, Following rows, and a story's root and replies: one roving focus over whichever the page shows.
const CARDS =
  ':is(.feed, .feed > .reply-stack) > article.live-post, .inbox-page > .inbox-list > li, .standalone-event > article#contribution, .standalone-replies article.conversation-message'
const ACTIONS = '.live-post-actions button, .message-actions button'
// shortcut: the "more" controls are found by their visible label; give them a data attribute if they multiply.
const MORE = ['Load more', 'Older stories', 'Older replies']
/** PersonalSettings announces a saved layout, so the keys change without a reload. */
export const preferencesSaved = 'timeline:preferences-saved'
const go = { 'go-following': routes.view('inbox'), 'go-saved': routes.view('saved'), 'go-home': '/' } as const

const frames = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn))
/** Resolves true once `done` holds, false after ten seconds: the page's own alert explains a failure. */
function settled(done: () => boolean) {
  return new Promise<boolean>((resolve) => {
    const start = Date.now()
    const timer = setInterval(() => {
      if (done() || Date.now() - start > 10000) {
        clearInterval(timer)
        resolve(done())
      }
    }, 100)
  })
}
const cards = () => [...document.querySelectorAll<HTMLElement>(CARDS)].filter((card) => card.checkVisibility())
const eventId = (card: HTMLElement) =>
  card.dataset.eventId ??
  card.closest<HTMLElement>('[data-reply-id]')?.dataset.replyId ??
  card.querySelector('a.inbox-story-title')?.getAttribute('href')?.split('/').pop()
const control = (card: HTMLElement, match: (button: HTMLButtonElement) => boolean) =>
  [...card.querySelectorAll<HTMLButtonElement>(ACTIONS)].find(match)

/** Keyboard triage (ADR 0058): j/k (or n/e on Colemak) move between cards, letters act on the focused one. */
export function KeyboardTriage({ principal }: { principal: Principal }) {
  const [layout, setLayout] = useState<KeyboardLayout>('qwerty'),
    [help, setHelp] = useState(false),
    [status, setStatus] = useState('')
  const last = useRef<HTMLElement | null>(null),
    goAt = useRef(0)
  useEffect(() => {
    const apply = (preferences: Preferences) => setLayout(preferences.keyboardLayout ?? 'qwerty')
    const saved = (event: Event) => apply((event as CustomEvent<Preferences>).detail)
    // QWERTY until the preference arrives; a failed read keeps it.
    void clientApi<Preferences>('preferences')
      .then(apply)
      .catch(() => {})
    window.addEventListener(preferencesSaved, saved)
    return () => window.removeEventListener(preferencesSaved, saved)
  }, [])
  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(''), 4000)
    return () => clearTimeout(timer)
  }, [status])
  useEffect(() => {
    const say = (text: string) => {
      setStatus('')
      requestAnimationFrame(() => setStatus(text))
    }
    function current() {
      const focused = document.activeElement?.closest<HTMLElement>(CARDS)
      return focused ?? (last.current?.isConnected ? last.current : null)
    }
    function focus(card: HTMLElement) {
      last.current = card
      const target = card.matches('li') ? card.querySelector<HTMLElement>('.inbox-story-title') : card
      target?.focus({ preventScroll: true })
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      card.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
    }
    async function move(step: 1 | -1) {
      const list = cards(),
        card = current(),
        index = card ? list.indexOf(card) : -1
      // Nothing chosen yet: start from the first card on screen rather than jumping to the top.
      if (index < 0) {
        const first = list.find((c) => c.getBoundingClientRect().bottom > 80) ?? list[0]
        if (first) focus(first)
        return
      }
      if (list[index + step]) return focus(list[index + step])
      if (step < 0) return
      const more = [...document.querySelectorAll<HTMLButtonElement>('main button')].find(
        (b) => MORE.includes(b.textContent?.trim() ?? '') && !b.disabled && b.checkVisibility(),
      )
      if (!more) return say('End of the list.')
      say('Loading more…')
      more.click()
      if (await settled(() => cards().length > list.length)) focus(cards()[index + 1])
    }
    async function press(card: HTMLElement, button: HTMLButtonElement | undefined, done: (on: boolean) => string) {
      if (!button || button.disabled) return say('Not available on this card.')
      const index = cards().indexOf(card),
        before = button.getAttribute('aria-pressed')
      button.click()
      if (!(await settled(() => !button.isConnected || button.getAttribute('aria-pressed') !== before))) return
      say(done(before !== 'true'))
      // Unsaving in Saved removes the card: keep the place by focusing the one that took its spot.
      if (!card.isConnected) {
        const list = cards()
        if (list.length) focus(list[Math.min(index, list.length - 1)])
      }
    }
    async function markRead(card: HTMLElement) {
      // Following: the row's own Mark read. Elsewhere: advance the story's read position to this card.
      if (card.matches('li')) {
        const button = [...card.querySelectorAll<HTMLButtonElement>('.inbox-story-actions button')].find((b) =>
          b.textContent?.startsWith('Mark read'),
        )
        if (!button) say('Already read.')
        else {
          // The row announces its own result.
          button.click()
          if (!(await settled(() => !button.isConnected))) return
        }
      } else {
        const id = eventId(card),
          sequence = card.closest<HTMLElement>('[data-sequence]')?.dataset.sequence
        if (!id || !sequence) return say('Not available on this card.')
        try {
          await clientApi(`events/${id}/conversation`, 'PUT', { readSequence: sequence })
          say('Marked read.')
        } catch (e) {
          return say(e instanceof Error ? e.message : 'Could not mark this read.')
        }
      }
      // After the row's own refocus, which runs in the frame its update lands in.
      frames(() => void move(1))
    }
    function reply(card: HTMLElement) {
      const button = control(
        card,
        (b) => b.getAttribute('aria-label')?.startsWith('Open conversation') || b.textContent?.trim() === 'Reply',
      )
      if (!button) return say(card.matches('li') ? 'Open the story to reply.' : 'Replying is not available here.')
      button.click()
      // The feed opens its conversation dialog first; the story page already holds the composer.
      frames(() =>
        document
          .querySelector<HTMLElement>(
            '#thread-reply-composer .compose-writing-input, #page-reply-composer .compose-writing-input',
          )
          ?.focus(),
      )
    }
    function act(action: TriageAction) {
      if (action === 'help') return setHelp(true)
      if (action === 'next' || action === 'previous') return void move(action === 'next' ? 1 : -1)
      if (action === 'go-following' || action === 'go-saved' || action === 'go-home') return location.assign(go[action])
      if (action === 'search') {
        const field = document.querySelector<HTMLInputElement>('#timeline-search input[name="q"]')
        if (!field?.checkVisibility()) document.querySelector<HTMLButtonElement>('.mobile-search-toggle')?.click()
        if (!field) return say('Search is on the Timeline.')
        return requestAnimationFrame(() => field.select())
      }
      const card = current()
      if (!card) return say(`Choose a card first: press ${layout === 'colemak' ? 'n' : 'j'}.`)
      if (action === 'open') {
        const open = card.querySelector<HTMLElement>(
          `.inbox-story-title, a.message-time, .live-post-actions button[aria-label^="Open conversation"]`,
        )
        return open ? open.click() : say('This story is already open.')
      }
      if (action === 'read-next') return void markRead(card)
      if (action === 'like')
        return void press(
          card,
          control(card, (b) => /^(un)?like /i.test(b.getAttribute('aria-label') ?? '')),
          (on) => (on ? 'Liked.' : 'Like removed.'),
        )
      if (action === 'save')
        return void press(
          card,
          control(card, (b) => /^save |from saved$/i.test(b.getAttribute('aria-label') ?? '')),
          (on) => (on ? 'Saved.' : 'Removed from saved.'),
        )
      if (action === 'reply') return reply(card)
      if (action === 'ask') {
        const id = eventId(card)
        // A listener that opens Ask calls preventDefault(); without one, Ask lives in the reply composer.
        const handled =
          id &&
          !window.dispatchEvent(new CustomEvent('opentimeline:ask', { detail: { eventId: id }, cancelable: true }))
        if (!handled) reply(card)
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return
      const action = triageAction(layout, event, {
        target: event.target instanceof HTMLElement ? event.target : null,
        blocked: Boolean(document.querySelector('dialog[open], .ui-action-menu-content')),
        afterGo: Date.now() - goAt.current < 1500,
      })
      goAt.current = action === 'go' ? Date.now() : 0
      if (!action || action === 'go') return
      event.preventDefault()
      act(action)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [layout])
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="triage-help-trigger"
        aria-label="Keyboard shortcuts"
        aria-keyshortcuts="?"
        title="Keyboard shortcuts (?)"
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          setHelp(true)
        }}
      >
        <Keyboard size={18} aria-hidden="true" />
      </Button>
      <Dialog open={help} onClose={() => setHelp(false)} title="Keyboard shortcuts" className="triage-help">
        <p className="triage-help-layout">
          {layout === 'colemak' ? 'Colemak' : 'QWERTY'} keys. Change the layout in{' '}
          <a href={routes.settings()}>Settings → Personal</a>.
        </p>
        {triageHelp(layout).map((group) => (
          <section key={group.title} className="triage-help-group">
            <h3>{group.title}</h3>
            <dl>
              {group.rows.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>
                    {row.keys.map((keys, i) => (
                      <Fragment key={keys}>
                        {i > 0 && <span className="triage-help-joiner">or</span>}
                        {keys.split(' ').map((key, j) => (
                          <Fragment key={key}>
                            {j > 0 && <span className="triage-help-joiner">then</span>}
                            <kbd>{key}</kbd>
                          </Fragment>
                        ))}
                      </Fragment>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <p className="field-help">Shortcuts pause while you type, or while a dialog or menu is open.</p>
      </Dialog>
      <p className="visually-hidden" role="status">
        {status}
      </p>
      {status && (
        <div className="toast triage-toast" aria-hidden="true">
          {status}
        </div>
      )}
    </>
  )
}
