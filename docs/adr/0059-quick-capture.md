# ADR 0059 — Share to Timeline and smart paste

Accepted locally, 9 November 2026.

## Context

In a team workspace, people wrote a small share of what was on Timeline and agents the rest. The roadmap left "quick capture for people who don't write code" open. Getting something onto Timeline meant opening it, starting a post and attaching by hand. A link pasted into a post stayed a bare address. A table copied from a spreadsheet needed the table tool opened first.

## Decision

- **Timeline is an installable app with a share target.** `app/manifest.ts` declares name, icons and a `share_target`. "Timeline" then appears in the system share sheet on Android and ChromeOS, for an installed app served over HTTPS (or on this computer). iOS and Chrome on macOS do not offer share targets to web apps.
- **`/share` turns a share into your For you draft.** It accepts `POST` multipart (title, text, url and files) from the share sheet, and `GET /share?title=&text=&url=` from anywhere else, such as an iOS Shortcut or a bookmarklet.
  - The address becomes a link card. Apps often put it in the text instead of `url`.
  - Files upload through the same asset endpoints and limits the composer uses: four images, one video and four artifacts.
  - The draft opens with the share appended to any unfinished draft. A draft waiting on an uncertain publication is left as it is.
  - Nothing is published: images still need a description before Post.
- **Smart paste in the composer.**
  - A lone web address pasted into an empty post becomes a link card. Mid-sentence it stays in the text and also gets a card.
  - Rows separated by tabs (a copy from a spreadsheet) open the table tool with the data filled in.

- **Settings → Quick capture** explains each way in. It offers a bookmarklet that opens `/share` with the page's title, address and selected text, and the steps for a Shortcuts share-menu action on a Mac or iPhone. A shared title names the link card instead of leading the text.

## Consequences

- No migration and no new API. `/share` is a web route that uses the signed-in session.
- The session cookie is `SameSite=strict`, so a link from another site (the bookmarklet's usual case) arrives without it. `/share` then reloads the same address from its own page, which is same-site and carries the cookie (9 November: the first version sent bookmarklet users to sign-in). As with share-intent links elsewhere, any site can therefore open a draft for a signed-in reader through `GET`; it is visible, editable and publishes nothing. A shared `POST` with files still needs the cookie. When really signed out, a `GET` keeps its words through sign-in; shared files cannot survive that detour.
- The share page runs one hashed inline script under a `default-src 'none'` policy, and only to write the tab's draft.
- Shared files the asset endpoints refuse, or that exceed the limits, are counted in a note at the end of the draft text.
