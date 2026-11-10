# ADR 0063 — Screenshots, page details and "already on Timeline" in quick capture

Accepted locally, 9 November 2026.

## Context

The extension (ADR 0061) shared a page's title, address and selection. Sharing what you see, or why a page matters, still took manual steps: a screenshot had to be saved and attached, the link card had no description, and a page already discussed got a second story. The owner asked for this with the simplest possible interaction, and everything stays local.

## Decision

- **Screenshots: Alt+Shift+S or "Share a screenshot to Timeline" in the right-click menu.** The extension captures the visible part of the tab and keeps it in this browser session. It opens `/share?capture=<extension id>`; the Timeline page asks the extension for the picture once (`chrome.runtime.sendMessage`, allowed only to `http://127.0.0.1/*` and `http://localhost/*` by `externally_connectable`) and uploads it with the reader's own session, like any attached image, described as "Screenshot of <page title>" until the reader refines it. The session cookie is SameSite=strict, so a file posted from the extension could not reach a signed-in `/share`; this way the extension still holds no credentials and has no host permissions. An uncollected screenshot expires after ten minutes.
- **Page details.** The extension and the bookmarklet read the page's own Open Graph title and description in the reader's tab; `/share?description=` puts it on the link card. Timeline still never fetches an address.
- **A selection is a quote.** Shared text becomes a Markdown quote, and the link card's address carries a text fragment (`#:~:text=`) that opens the page at that passage.
- **Already on Timeline.** `GET /v1/search?link=<address>` finds contributions with a link card to that address (the `#fragment` is ignored on both sides). `/share` asks for up to three stories; the composer lists them with **Reply there**, which moves the draft to that story's reply composer.

## Consequences

- A screenshot needs Chrome on the same computer as Timeline. A Timeline at another address receives the share without the picture and says so.
- Area screenshots, author and date are left out: they add steps or fields the reader did not ask for.
- `link` is not part of saved searches.
