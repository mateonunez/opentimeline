# ADR 0077 — Command palette

Accepted, 12 November 2026.

## Context

Moving around OpenTimeline takes the sidebar (hidden behind *More* on a phone), the search field (only on feed and Folks pages) and Settings' own navigation. People who live on the keyboard already have keyboard triage (ADR 0058) for acting on cards, but nothing that jumps straight to a page, a space, a setting or a story by name. A command palette is the familiar answer; it is tried first as a personal feature preview (ADR 0021), off by default.

## Decision

- **A personal preview, `command-palette`.** Off by default, opt-in in Settings › Feature previews. With it off, nothing changes: no button, no shortcut.
- **⌘K or Ctrl+K opens it on every page with the top bar**, feed, story, space, Folks and Settings pages included, and pressing it again closes it. Shift or Alt with K is left alone, and so is the shortcut while another dialog (a composer, a story, the shortcut help) is open. It works while typing, as palettes usually do. A ⌘ button in the top bar opens it too, so a phone or a mouse reaches it. Keyboard triage's single letters never collide: they ignore ⌘/Ctrl and pause while a dialog is open.
- **What it lists.**
  - *Pages*: the sidebar's navigation (one source, `navigation`), plus Latest, Files, Your profile and Leaderboard. Files opens the existing file search without requiring words.
  - *Spaces*: the spaces the viewer reads, from `GET /v1/spaces` on the first opening.
  - *Actions*: New post (for those who can publish; the home page opens its composer in place, like the sidebar's New post), switch theme, and the keyboard-shortcuts help.
  - *Settings*: the sections `settingsNavigation` gives this viewer, so roles see only what they already see in Settings.
  - *Stories*: two or more typed characters search stories through `GET /v1/search` (`order=relevance`, `collapse=story`, five results, 250 ms after the last key, earlier requests aborted), and *Search for "…"* opens the full search page. The API keeps its organization and space rules; the palette adds no scope of its own and no new route. Private work stays out of these global results even for members (ADR 0079); a private Space remains a navigation destination for its members.
- **Ranking is local and pure** (`apps/web/lib/command-palette.ts`): a label that starts with the query, then a word that does, then the query anywhere in the label, then every typed word in the label or its keywords (a space's slug, `settings`, `compose`…), then the label's letters in order. Equal matches keep their listed order; groups follow their best match; stories keep the server's relevance order after the commands.
- **Accessibility.** The shared `Dialog` (focus moves in, Escape and the backdrop close it, focus returns to where it was), an ARIA combobox field that owns the keyboard (arrows wrap, Enter opens, the active option is `aria-activedescendant` and scrolls into view), a listbox with labelled groups, and a polite status for searching and result counts. No motion is added; phones get 44px rows and no key hints.
- **Usage** is recorded on each opening (`POST /v1/feature-previews/usage`, at most once a minute), the evidence for graduating or removing it.

## Consequences

- No API, MCP or migration change: the catalog's new key is accepted by the existing preview routes, and the `memberships` check already accepts any boolean key.
- Recent items, commands contributed by the page in view (such as acting on the open story) and people search are left out; each can be added if usage says the palette is worth keeping.
