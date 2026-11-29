# OpenTimeline media

Remotion project behind the agents loop, the social preview and the banner, and the `Recap` composition that the `video-recap` Ask job renders (ADR 0035). The original demo composition remains here. The current [public demo](../hyperframes/README.md) is produced with HyperFrames. Its workspace is synthetic.

Pinned: `remotion`, `@remotion/cli`, `@remotion/renderer` 4.0.540 · `react`, `react-dom` 19.3.1 · TypeScript 7.0.2.

```sh
pnpm install --ignore-workspace --allow-build=esbuild   # standalone: not part of the app workspace
pnpm run studio            # preview and edit in the browser

# README hero, 960×540, 20 s. The composition runs at 30 fps; the GIF keeps every 2nd frame (15 fps) and loops forever.
pnpm exec remotion render Demo ../../docs/assets/opentimeline-demo.mp4 --codec=h264 --pixel-format=yuv420p --color-space=bt709 --crf=20
pnpm exec remotion render Demo ../../docs/assets/opentimeline-demo.gif --codec=gif --every-nth-frame=2

# Landing video, 1920×1080 (H.264 puts its index first), and its poster: a frame of the feed, saved as WebP (quality 80)
pnpm exec remotion render Demo ../../apps/website/public/media/opentimeline-demo.mp4 --codec=h264 --pixel-format=yuv420p --color-space=bt709 --crf=23 --scale=2
pnpm exec remotion still Demo poster.png --frame=106 --scale=2   # → ../../apps/website/public/media/opentimeline-demo-poster.webp

# Agents-over-MCP loop, 960×540, 6.7 s
pnpm exec remotion render Agents ../../docs/assets/opentimeline-agents.gif --codec=gif --every-nth-frame=2

# Brand stills
pnpm exec remotion still SocialPreview ../../docs/assets/social-preview.png   # 1280×640
pnpm exec remotion still Banner ../../docs/assets/banner.png                  # 1600×400
```

`pnpm run render:all` runs all five. Scene timing lives in `SCENES` in `src/Demo.tsx`.

`../../docs/assets/mark.svg`, `logo.svg` and `logo-light.svg` come from `../tools/wordmark.py`, which outlines the wordmark from DM Sans so the SVGs need no font:

```sh
cd .. && uv run --no-project --with fonttools --with brotli --with uharfbuzz python -I tools/wordmark.py .   # writes ../docs/assets
```

## Video recap

`Recap` (1280×720) turns plain recap data into a captioned video: an opening, one scene per section with a timeline rail, and a closing. Each scene stays on screen for its reading time. `src/recap-data.ts` owns the data shape, its limits, the timing, the chapters and the transcript.

```sh
node scripts/recap-job.ts --schema                                   # the input JSON Schema
node scripts/recap-job.ts --input recap.json --output-dir out/       # out/recap.mp4, AG-UI events on stdout
```

The script is the `video-recap` job's command: an Ask responder writes the data from the conversation, and the script validates and renders it. Input text is rendered as text, never as markup.

## Fonts

DM Sans (`public/fonts/dm-sans.woff2`) is licensed under the SIL Open Font License 1.1; see `public/fonts/dmsans-OFL.txt`. Geist (`public/fonts/geist-latin.woff2`), the web app's interface font, draws the product screens in the demo; it is licensed under the SIL Open Font License 1.1, see `public/fonts/Geist-LICENSE.txt`. The demo's reading view uses the system serif (Charter on macOS), as the web app does. Code uses the system monospace font.
