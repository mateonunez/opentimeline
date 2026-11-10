# ADR 0057 — Reading lab: three reading experiments behind one preview

Accepted locally, 6 November 2026.

## Context

The reading view (ADR 0056) left three long-form ideas out because each changes the feel of a story page:
- a serif reading face;
- an outline that stays beside a long report;
- replies in a side panel, as Medium shows responses.

The owner asked to try them as an experiment rather than ship them as defaults.

## Decision

The `reading-lab` feature preview (off by default, recorded in preview usage) turns on all three, on story pages only:

1. **Serif body.** The body and the deck use Charter (shipped with macOS and iOS, Medium's face), falling back to Bitstream Charter, Sitka Text, Cambria and Georgia. The body is 20px at 1.65. Titles, headings and interface text stay in Geist. Nothing is downloaded.
2. **Outline rail.** On screens 1200px and wider, a story's "On this page" outline (two or more headings) stays open in the left margin. It marks the section being read, with `aria-current="location"`, using an IntersectionObserver. Narrower screens keep the collapsible outline.
3. **Replies panel.** **Replies · N** in the action bar opens the replies section as a right-hand panel, full width on phones. The story stays readable beside it. Opening focuses the panel heading; Escape or the close button returns focus to the toggle. Reply, keyboard `r`, a quoted Ask and links to `#replies` or to a reply open it.

## Consequences

- One preview judges all three together; usage tells whether readers keep it on. A follow-up can graduate them one by one.
- While the panel is closed, its replies are hidden, so keyboard triage moves only through the story until the panel opens.
- Reading editions and reports without Markdown headings show no outline, as before.
