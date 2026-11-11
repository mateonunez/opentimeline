# OpenTimeline website

The public landing page: one static page with the demo video, built with Next.js and exported to `out/`, so any static host can serve it.

```sh
pnpm --filter @opentimeline/website dev     # http://127.0.0.1:4440
SITE_ORIGIN=https://example.org SITE_INDEXABLE=true pnpm --filter @opentimeline/website build
```

| Variable | Default | Effect |
| --- | --- | --- |
| `SITE_ORIGIN` | `http://127.0.0.1:4440` | The public address. Canonical URL, Open Graph, sitemap, robots and structured data are built from it. |
| `SITE_INDEXABLE` | unset | `true` lets search engines index the build and publishes the sitemap in `robots.txt`. It requires an `https://` origin; previews stay `noindex`. |

What the build ships for search engines and link previews:

- `<title>`, a description under 160 characters, the canonical URL, Open Graph and Twitter cards with `public/social-preview.png`;
- `og:video` with the MP4 demo, so platforms that play inline video show it;
- JSON-LD for the website, the software, its source code, the demo video and the FAQ;
- `sitemap.xml` with a video entry (no build-time `lastmod`), `robots.txt`, `manifest.webmanifest` and `llms.txt` for language models;
- a 404 that is `noindex` with no canonical, and a poster preloaded as the largest image on the first screen.

`next build` ends with `scripts/check-seo.mjs`, which reads the export with the same variables and fails the build when any of this goes missing: one title and h1, a 70–160 character description, the canonical, robots matching `SITE_INDEXABLE`, every Open Graph and Twitter tag with alt text, `og:video`, the JSON-LD graph, local files behind every shared URL, and the sitemap and robots rules above.

The demo is rendered from `media/remotion` (`Demo` composition, `--scale=2`, H.264 with `faststart`; poster as WebP) and shows only synthetic data. Content lives in `content/`; the page in `app/page.tsx`.
