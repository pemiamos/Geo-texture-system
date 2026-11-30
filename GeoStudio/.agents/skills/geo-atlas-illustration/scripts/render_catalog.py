"""Build a self-contained local specimen book using one synthetic valley. Pillow + NumPy."""
import argparse
import base64
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from compose import LIBRARY, compose, get_font


def relief():
    w, h = 1280, 800
    rng = np.random.default_rng(215)
    y, x = np.mgrid[0:h, 0:w]
    center = h*(.5 + .17*np.sin(x/w*6.4) + .055*np.sin(x/w*16+.3))
    distance = np.abs((y-center)/h)
    noise = np.zeros_like(distance)
    for cell in (160,80,40,20,10,5):
        grid = Image.fromarray(rng.uniform(-1,1,(h//cell+1,w//cell+1)).astype("float32"))
        noise += np.asarray(grid.resize((w,h),Image.Resampling.BICUBIC))*cell/290
    ridges = np.abs(np.sin(x/88 + y/95 + noise*5))
    z = (distance**.65) * (.65 + .36*ridges + .22*noise)
    dy, dx = np.gradient(z)
    light = np.clip((dx+dy*.8)*28,-.32,.27)
    return x, y, center, z, light


def rgb(color):
    return np.array(tuple(bytes.fromhex(color[1:])))


def valley(p, data):
    x,y,center,z,light = data
    c = p["colors"]
    norm = np.clip(z/np.quantile(z,.985),0,1)
    if "scale" in p:
        colors = np.array([rgb(v) for v in p["scale"]])
        base = colors[np.minimum(4,(norm*5).astype(int))]
    else:
        amount = (.17 + norm*.76)[...,None]
        base = (1-amount)*rgb(c["paper"]) + amount*rgb(c["terrain"])
    # Contours accompany the shaded relief, with a continuous channel in the valley floor.
    contour = np.maximum(0, 1-np.abs(norm*19-np.round(norm*19))/.055)
    color = base*(1+light[...,None]) + (rgb(c["ink"])-base)*contour[...,None]*.22
    color[np.abs(y-center)<p["strokesPx"]["primary"]*.8] = rgb(c["water"])
    im = Image.fromarray(np.uint8(np.clip(color,0,255)))
    d = ImageDraw.Draw(im)
    font = get_font(p["fonts"]["body"],p["typePx"]["label"])
    for label,px,py in [("谷地",340,int(center[0,340])),("山坡",975,155)]:
        tx,ty = px+53,py-66
        d.line((px,py,tx-7,ty+16), fill=c["ink"],width=p["strokesPx"]["leader"])
        d.ellipse((px-4,py-4,px+4,py+4),fill=c["accent"])
        d.text((tx,ty),label,font=font,fill=c["ink"],stroke_width=3,stroke_fill=c["paper"],anchor="lt")
    if "scale" in p:
        d.rectangle((30,690,410,775),fill=c["paper"])
        for i, color in enumerate(p["scale"]):
            d.rectangle((47+i*69,709,115+i*69,728),fill=color)
        f = get_font(p["fonts"]["body"],22)
        d.text((47,738),"低",font=f,fill=c["ink"],anchor="lt")
        d.text((392,738),"高",font=f,fill=c["ink"],anchor="rt")
    return im


def specimen(p,data):
    note = "蓝色水线沿谷底延伸，等高线显示两岸坡面的起伏。"
    if "scale" in p:
        note = "相对高度分五档显示，浅深与色相随档位变化。"
    sheet = compose(p,valley(p,data),"山谷的两岸","河谷地形示意",note,
                    "合成地形 · 字体、版式与设色样张",p["id"])
    sheet.thumbnail((840,840),Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    sheet.save(buffer,"WEBP",quality=84)
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("output",type=Path)
    args=ap.parse_args()
    presets=json.loads(LIBRARY.read_text(encoding="utf-8"))["presets"]
    data=relief()
    cards=[]
    for p in presets:
        c=p["colors"]
        swatches="".join(f'<i style="background:{color}" title="{key} {color}"></i>'
                         for key,color in c.items())
        fonts=p["fonts"]
        cards.append(f'''<article data-group="{p['family']}"><button class="plate" aria-label="放大 {p['id']} {p['name']}"><img alt="{p['name']}的排版试样" src="data:image/webp;base64,{specimen(p,data)}"></button>
        <h2><small>{p['id']}</small> {p['name']}</h2><p>{fonts['headline']} × {fonts['body']} · {p['layout']}</p>
        <div class="swatches">{swatches}</div><details><summary>参数与调用</summary><p>{p['canvas'][0]} × {p['canvas'][1]} px　数字 {fonts['digits']}　标题 {p['typePx']['headline']} px</p>
        <p>{'　'.join(k+' '+c[k] for k in c)}</p><code>用 $geo-atlas-illustration 的 {p['id']}「{p['name']}」出图。</code></details></article>''')
    groups=list(dict.fromkeys(p["family"] for p in presets))
    filters='<button aria-pressed="true">全部</button>'+''.join(f'<button aria-pressed="false">{g}</button>' for g in groups)
    html='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>地理图版 · 预设选册</title>
<style>*{box-sizing:border-box}body{margin:0 auto;max-width:1600px;padding:4vw;background:#f7f5ef;color:#1c332e;font:16px/1.6 "Microsoft YaHei",sans-serif}header{border-top:3px solid #213f35;padding-top:18px}h1{font:clamp(34px,5vw,68px)/1.1 SimSun,serif;margin:16px 0}header p{color:#53665c}nav{display:flex;gap:6px;flex-wrap:wrap;margin:24px 0}button{font:inherit;cursor:pointer}nav button,dialog button{color:inherit;background:transparent;border:1px solid #aaa99c;padding:5px 13px;border-radius:3px}button[aria-pressed=true]{background:#294c40;color:white}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:32px 22px}article{min-width:0;border-top:1px solid #b9b9ab;padding-top:12px}.plate{border:0;background:#e8e6de;width:100%;height:300px;padding:12px}.plate img{width:100%;height:100%;object-fit:contain}h2{font:26px SimSun,serif;margin:15px 0 4px}small{font:14px Consolas;color:#63766b}article p{margin:5px 0;color:#52655c;font-size:14px}.swatches{display:flex;gap:3px;margin:9px 0}.swatches i{width:27px;height:9px;border:1px solid #0001}summary{cursor:pointer;font-size:14px}code{user-select:all;overflow-wrap:anywhere}dialog{color:inherit;background:#f8f7f2;border:0;max-width:96vw}dialog::backdrop{background:#16231ed9}dialog img{display:block;max-width:86vw;max-height:76vh;margin:auto}dialog footer{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:8px}</style>
<header><h1>地理图版预设选册</h1><p>36 套配方共用一幅合成谷地，方便比较标题、版心和颜色。点图放大，按编号调用。</p></header><nav aria-label="按系列筛选">FILTERS</nav><main>CARDS</main>
<dialog><img alt="放大的排版试样"><footer><strong></strong><button>关闭</button></footer></dialog>
<script>const cards=[...document.querySelectorAll('article')],dlg=document.querySelector('dialog');document.querySelector('nav').onclick=e=>{if(e.target.tagName!=='BUTTON')return;for(const b of e.currentTarget.children)b.setAttribute('aria-pressed',String(b===e.target));for(const c of cards)c.hidden=e.target.textContent!=='全部'&&c.dataset.group!==e.target.textContent};for(const c of cards)c.querySelector('.plate').onclick=()=>{dlg.querySelector('img').src=c.querySelector('img').src;dlg.querySelector('strong').textContent=c.querySelector('h2').textContent;dlg.showModal()};dlg.querySelector('button').onclick=()=>dlg.close();</script></html>'''
    args.output.write_text(html.replace("FILTERS",filters).replace("CARDS","".join(cards)),encoding="utf-8")


if __name__ == "__main__":
    main()
