# OpenTimeline brand assets

OpenTimeline uses one amber identity across the app, the README and the social preview.

- `timeline-mark.svg` is an original geometric drawing for OpenTimeline: a ring crossed by a diagonal timeline with three event nodes, on a rounded amber tile. Its accessible name is "OpenTimeline".
- `components/brand.tsx` pairs the mark with the **OpenTimeline** wordmark. DM Sans is self-hosted from `fonts/` with its license; the rest of the interface uses the foundation typography.
- `../../app/favicon.ico` and `../../app/apple-icon.png` are raster exports of the same SVG; the SVG is the maintained source. The ICO includes 16, 32, 48 and 64px sizes. The Apple icon uses an opaque `#fff8eb` background and 12px padding at 180px.
- The main color is `#F59E0B` in both themes, with `#171717` ink on amber. Textual accents use `--brand-text: #8c5200` on light surfaces and amber on dark surfaces for readable contrast.

Fonts in `fonts/` keep their own licenses: DM Sans and Newsreader under the SIL Open Font License (`dmsans-OFL.txt`, `newsreader-OFL.txt`), Geist under its license (`Geist-LICENSE.txt`).

Re-export the icons from the repository root when the source changes:

```sh
node scripts/brand-icons.mjs
```

The exporter uses the existing Sharp installation, checks that each favicon size keeps the ink drawing, and writes PNG-backed ICO entries.
