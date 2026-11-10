# ADR 0061 — Share to Timeline as a local Chrome extension

Accepted locally, 9 November 2026.

## Context

Quick capture (ADR 0059) gave a bookmarklet and a Shortcuts action for Macs, where web share targets do not exist. The owner tried the bookmarklet and judged that an extension would serve better: it needs no bookmarks bar, reacts to a right-click on a selection, link or image, and has a keyboard shortcut. OpenTimeline runs locally for now, so the extension must too, without extra moving parts.

## Decision

- **`apps/extension` is a Manifest V3 extension of plain files, loaded unpacked.** There is no build step, no Web Store listing and no package; `git pull` and a reload on `chrome://extensions` update it.
- **It only opens `/share`.** The toolbar button and Alt+Shift+T share the page's title and address with the selected text. The context menu shares the page, a selection, a link or an image's address. Each opens a tab on the configured Timeline (default `http://127.0.0.1:4430`, set in Options), and Timeline makes the For you draft exactly as it does for the bookmarklet.
- **No credentials, no requests of its own.** Permissions are `contextMenus`, `storage` (the Timeline address), `activeTab` and `scripting` (to read the selection when the toolbar button is used). The extension has no host permissions.
- The shared URL is built by `share-url.js`, tested with node:test like the rest of the repository.

## Consequences

- An image shares its address as a link card, not the image itself. Attaching images or screenshots would mean uploading from the extension, which needs credentials or host permissions; that is left until it is wanted.
- Pages the extension may not script (`chrome://`, the Web Store) share their title and address without a selection.
- Other Chromium browsers can load the same folder; Firefox and Safari are not covered.
