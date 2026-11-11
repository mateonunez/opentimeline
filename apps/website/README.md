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
- `sitemap.xml` with a video entry, `robots.txt`, `manifest.webmanifest` and `llms.txt` for language models.

The demo is rendered from `media/remotion` (`Demo` composition, `--scale=2`, H.264 with `faststart`) and shows only synthetic data. Content lives in `content/`; the page in `app/page.tsx`.
