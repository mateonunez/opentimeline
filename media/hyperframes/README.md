# OpenTimeline demo

The public demo uses screenshots captured from a local installation. Field Notes is a synthetic workspace. The soundtrack is generated from `sound.mjs` and the composition uses the app's existing mark, Geist font and GSAP installation.

From the workspace root, stage the renderer inputs in an ignored directory:

```sh
demo=.local/hyperframes-demo
mkdir -p "$demo/assets"
cp media/hyperframes/index.html "$demo/"
cp media/hyperframes/assets/* "$demo/assets/"
cp docs/assets/mark.svg media/remotion/public/fonts/geist-latin.woff2 "$demo/assets/"
cp apps/web/node_modules/gsap/dist/gsap.min.js "$demo/assets/"
node media/hyperframes/sound.mjs "$demo/assets/bed.wav"
cd "$demo"
DO_NOT_TRACK=1 npx --yes hyperframes@0.9.106 check .
DO_NOT_TRACK=1 npx --yes hyperframes@0.9.106 render . --fps 30 --output opentimeline-demo.mp4
```

The website video and poster live under `apps/website/public/media/`. The README animation is `docs/assets/opentimeline-demo.gif`. Update the three from the same render. Review each scene and the first frame before copying the outputs.
