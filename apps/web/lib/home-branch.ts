const key = 'timeline:home-branch'

type HomeBranch = { eventId: string; storyId: string; top: number }

export function rememberHomeBranch(eventId: string, storyId: string, link: HTMLAnchorElement | null) {
  if (!link) return
  try {
    sessionStorage.setItem(key, JSON.stringify({ eventId, storyId, top: link.getBoundingClientRect().top }))
  } catch {
    // The branch and its Home link still work when storage is disabled.
  }
}

function savedBranch(): HomeBranch | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as HomeBranch | null
    if (saved && typeof saved.eventId === 'string' && typeof saved.storyId === 'string' && Number.isFinite(saved.top))
      return saved
  } catch {
    // The branch and its Home link still work when storage is disabled.
  }
}

export function returningFromBranch(eventId: string) {
  return savedBranch()?.eventId === eventId
}

export function restoreBranchFocus(link: HTMLAnchorElement, storyId: string) {
  const saved = savedBranch()
  if (saved?.storyId !== storyId) return
  // The representative reply can change after the reader opens it. Restore the story's branch position.
  const frame = requestAnimationFrame(() => {
    sessionStorage.removeItem(key)
    scrollBy({ top: link.getBoundingClientRect().top - saved.top, behavior: 'instant' })
    link.focus({ preventScroll: true })
  })
  return () => cancelAnimationFrame(frame)
}
