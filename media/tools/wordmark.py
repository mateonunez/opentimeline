"""Build docs/assets/mark.svg, logo.svg and logo-light.svg with the wordmark outlined from DM Sans.

Run from the media folder:
  uv run --no-project --with fonttools --with brotli --with uharfbuzz python -I tools/wordmark.py
"""
import io
import pathlib
import sys

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
FONT = ROOT / "remotion/public/fonts/dm-sans.woff2"
WEIGHT = 700
SIZE = 54  # px, next to an 80px tile
TRACKING = -0.015  # em

MARK = """<rect width="80" height="80" rx="20" fill="#F59E0B"/>
<circle cx="40" cy="40" r="23" fill="none" stroke="#171717" stroke-width="4.5"/>
<path d="M17 63 63 17" fill="none" stroke="#171717" stroke-width="4.5" stroke-linecap="round"/>
<circle cx="27" cy="53" r="4.5" fill="#F59E0B" stroke="#171717" stroke-width="3.5"/>
<circle cx="40" cy="40" r="4.5" fill="#F59E0B" stroke="#171717" stroke-width="3.5"/>
<circle cx="53" cy="27" r="4.5" fill="#F59E0B" stroke="#171717" stroke-width="3.5"/>"""

font = instancer.instantiateVariableFont(TTFont(FONT), {"wght": WEIGHT})
font.flavor = None
data = io.BytesIO()
font.save(data)
upem = font["head"].unitsPerEm
cap = font["OS/2"].sCapHeight
order = font.getGlyphOrder()
glyphs = font.getGlyphSet()

hbfont = hb.Font(hb.Face(hb.Blob(data.getvalue())))
buf = hb.Buffer()
buf.add_str("OpenTimeline")
buf.guess_segment_properties()
hb.shape(hbfont, buf, {"kern": True, "liga": False})

scale = SIZE / upem
gap = 22
baseline = 40 + cap * scale / 2
x = 80 + gap
parts = {"open": SVGPathPen(glyphs), "timeline": SVGPathPen(glyphs)}
for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
    pen = parts["open" if info.cluster < 4 else "timeline"]
    glyphs[order[info.codepoint]].draw(TransformPen(pen, (scale, 0, 0, -scale, x + pos.x_offset * scale, baseline)))
    x += pos.x_advance * scale + TRACKING * SIZE
width = round(x - TRACKING * SIZE + 2)


def svg(open_fill: str, rest_fill: str, title: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} 80" width="{width}" height="80" role="img" aria-label="OpenTimeline">\n'
        f"<title>{title}</title>\n{MARK}\n"
        f'<path fill="{open_fill}" d="{parts["open"].getCommands()}"/>\n'
        f'<path fill="{rest_fill}" d="{parts["timeline"].getCommands()}"/>\n</svg>\n'
    )


brand = ROOT.parent / "docs" / "assets"
brand.mkdir(exist_ok=True)
(brand / "mark.svg").write_text(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="80" height="80" role="img" aria-label="OpenTimeline">\n'
    f"<title>OpenTimeline</title>\n{MARK}\n</svg>\n"
)
(brand / "logo.svg").write_text(svg("#F59E0B", "#F5F5F5", "OpenTimeline"))
(brand / "logo-light.svg").write_text(svg("#8C5200", "#171717", "OpenTimeline"))
print("width", width, "baseline", round(baseline, 2), "cap", cap)
