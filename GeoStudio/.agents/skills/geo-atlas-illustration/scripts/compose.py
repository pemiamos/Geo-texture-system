"""Apply a geo-atlas preset to an existing map plate. Requires Pillow."""
import argparse
import json
import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps


LIBRARY = Path(__file__).resolve().parents[1] / "references" / "presets.json"
FONT_FILES = {
    "宋体": "simsun.ttc", "仿宋": "simfang.ttf", "楷体": "simkai.ttf",
    "黑体": "simhei.ttf", "等线": "Deng.ttf", "微软雅黑": "msyh.ttc",
    "Georgia": "georgia.ttf", "Bahnschrift": "bahnschrift.ttf", "Consolas": "consola.ttf",
}


def get_font(name, size, bold=False):
    filename = {"等线": "Dengb.ttf", "微软雅黑": "msyhbd.ttc"}.get(name) if bold else None
    return ImageFont.truetype(str(Path(os.environ.get("WINDIR", "C:/Windows")) /
                                  "Fonts" / (filename or FONT_FILES[name])), size)


def put_text(draw, text, box, family, size, color, leading, center=False, bold=False):
    if not text:
        return 0
    x, y, width, height = box
    for px in range(size, max(12, int(size * 0.70)) - 1, -1):
        font = get_font(family, px, bold)
        lines = []
        for paragraph in text.splitlines():
            line = ""
            for char in paragraph:
                if line and draw.textlength(line + char, font) > width:
                    lines.append(line.rstrip())
                    line = ""
                line += char
            lines.append(line.rstrip())
        step = round(px * leading)
        if (len(lines) - 1) * step + px <= height:
            for n, line in enumerate(lines):
                left = x + (width - draw.textlength(line, font)) / 2 if center else x
                draw.text((left, y + n * step), line, font=font, fill=color, anchor="lt")
            return (len(lines) - 1) * step + px
    raise ValueError("该版心放不下文字，请精简或换版式：" + text)


def compose(preset, picture, title, subtitle, note, source, code=""):
    w, h = preset["canvas"]
    regions = {key: tuple(round(val * dim) for val, dim in zip(region, (w,h,w,h)))
               for key, region in preset["regions"].items()}
    palette, sizes, fonts = preset["colors"], preset["typePx"], preset["fonts"]
    sheet = Image.new("RGB", (w,h), palette["paper"])
    draw = ImageDraw.Draw(sheet)
    center = preset["align"] == "中"
    leading = preset["leading"]
    x,y,bw,bh = regions["title"]
    reserved = round(bh * .33) if subtitle else 0
    used = put_text(draw, title, (x,y,bw,bh-reserved), fonts["headline"], sizes["headline"],
             palette["ink"], leading, center, fonts["weight"] >= 700)
    sub_y = min(bh-reserved, used + round(sizes["subtitle"]*.65))
    put_text(draw, subtitle, (x,y+sub_y,bw,bh-sub_y), fonts["body"], sizes["subtitle"],
             palette["muted"], leading, center)
    x,y,bw,bh = regions["map"]
    fitted = ImageOps.contain(ImageOps.exif_transpose(picture).convert("RGBA"), (bw,bh),
                              Image.Resampling.LANCZOS)
    sheet.paste(fitted, (x+(bw-fitted.width)//2,y+(bh-fitted.height)//2), fitted)
    x,y,bw,bh = regions["legend"]
    if note:
        draw.line((x,y,x+bw,y), palette["accent"], preset["strokesPx"]["primary"])
        put_text(draw,note,(x,y+18,bw,bh-18),fonts["body"],sizes["note"],palette["ink"],leading,center)
    x,y,bw,bh = regions["source"]
    code_width = round(draw.textlength(code,get_font(fonts["digits"],sizes["source"]))) if code else 0
    put_text(draw,source,(x,y,bw-code_width-20,bh),fonts["body"],sizes["source"],palette["muted"],leading)
    if code:
        draw.text((x+bw,y),code,font=get_font(fonts["digits"],sizes["source"]),fill=palette["muted"],anchor="rt")
    return sheet


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    for field in ("preset","image","title","source","output"):
        ap.add_argument("--"+field,required=True)
    for field in ("subtitle","note","code"):
        ap.add_argument("--"+field,default="")
    args = ap.parse_args()
    presets = json.loads(LIBRARY.read_text(encoding="utf-8"))["presets"]
    preset = next((p for p in presets if args.preset in (p["id"],p["name"])), None)
    if not preset:
        ap.error("未找到该预设：" + args.preset)
    if Path(args.image).resolve() == Path(args.output).resolve():
        ap.error("请指定新的输出文件")
    with Image.open(args.image) as picture:
        sheet = compose(preset,picture,args.title,args.subtitle,args.note,args.source,args.code)
    sheet.save(args.output, format="PNG")


if __name__ == "__main__":
    main()
