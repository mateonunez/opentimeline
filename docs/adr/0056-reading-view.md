# ADR 0056 — A story reads like long-form writing

Accepted locally, 6 November 2026.

## Context

A story page put chrome before content, in this order:
1. a breadcrumb;
2. a "Read this story in order" panel, even when there was nothing to resume;
3. a sticky action row;
4. a 28px title;
5. 16px body text.

Follow, Mark read and Acknowledge sat at the very bottom, after a reply composer that was always open. In the feed, a contribution written in Markdown without a summary showed its whole text: line clamping cannot cut across paragraphs. The owner asked for reading on a par with Medium and similar long-form readers.

## Decision

- **Measure and type.** Body text is 19px at 1.7 line height (17px on phones), in the existing 680px column, about 70 characters a line. Paragraphs get 1.1em of space, headings 1.3em, quotes a brand rule. Geist stays the typeface: the design system is sans-serif, and reading quality here comes from size, measure and rhythm.
- **One order, content first:**
  1. the topics as a kicker;
  2. the title as the page's only h1 (clamped between 28px and 40px, balanced);
  3. the summary as a deck;
  4. a byline: author, time, minutes to read (230 words a minute plus a few seconds per image, chart or table), and the reply count linking to the replies;
  5. one action bar (Reply, Like, Save) that does not stick;
  6. the body, then the related link.
- **A quiet frame.**
  - The top bar keeps back, the mark with the contribution's kind, the bell, the menu and the theme, with no breadcrumb.
  - A 2px bar under it fills as the reader moves through the story.
  - The column has no side rules.
- **The end, then the replies.**
  - Follow, Mark read and Acknowledge close the story, before the replies.
  - The replies section has its own heading and count.
  - The resume panel appears there, and only when there is something to resume.
  - The reply box is one line ("Add a reply…") until chosen. Reply, keyboard `r` and a quoted Ask (`#page-reply-composer`) open it.
  - Replies read at 16px.
- **The feed shows a preview, not the post:**
  - Markdown previews stop after six lines with a fade;
  - a card names its reading time when it is two minutes or more.
- **Real 404s.** The root loading screen streamed the page before a missing path could answer, so unknown pages returned 200. It is removed, and missing pages return 404. Pages render in about 100 ms, so the loading screen was only a flash.

## Consequences

- The first screen of a story is its title, summary and opening paragraph, not controls.
- The selectors that keyboard triage, Ask anywhere and search navigation rely on are unchanged: `#contribution`, `#page-reply-composer` and `.standalone-replies .conversation-message`.
- Search highlights skip a few common English words ("and", "the") beside other words.
- Out of scope: a serif reading face, a table of contents for long reports, and side-by-side replies (Medium's drawer).
