#!/usr/bin/env python3
"""Draws the dark panel at the left of every setup page, for both editions, in the five sizes Inno Setup picks from.
Needs Google Chrome or Chromium and Pillow:   python3 installer/panel.py
The colours and the light are those of the software itself (client/src/art/dark.webp)."""
import base64, pathlib, shutil, subprocess, tempfile
from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
W, H = 268, 604  # the panel at 100% with the 10-point type of [LangOptions]
art = base64.b64encode((HERE / "../client/src/art/dark.webp").resolve().read_bytes()).decode()
logo = (HERE / "panel-arata.svg").read_text()
mark = '<svg viewBox="0 0 64 64" width="52"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#5b9aff"/><stop offset="1" stop-color="#1f6fe0"/></linearGradient></defs><rect width="64" height="64" rx="14.5" fill="url(#g)"/><path d="M20 14h24v36l-4-3-4 3-4-3-4 3-4-3-4 3z" fill="#fff"/><path d="M25 23h14M25 29h14M25 35h8" stroke="#1f6fe0" stroke-width="2.6" stroke-linecap="round"/></svg>'
heads = {"arata": f'<div style="width:150px">{logo}</div>', "assets": f'{mark}<b>Billing Software</b>'}
chrome = next(c for c in ("google-chrome", "chromium", "chromium-browser") if shutil.which(c))
for folder, head in heads.items():
    page = f"""<meta charset=utf-8><style>*{{margin:0}}body{{width:{W}px;height:{H}px;overflow:hidden;position:relative;background:#000;font-family:'Segoe UI',Inter,sans-serif;color:#fff}}
    .a{{position:absolute;inset:0;background:url(data:image/webp;base64,{art}) 62% 0/auto 128%}} .b{{position:absolute;inset:0;background:linear-gradient(180deg,rgba(7,14,26,.15),rgba(7,14,26,.55) 30%,rgba(5,9,18,.72))}}
    .h{{position:absolute;left:36px;top:42px}} b{{display:block;margin-top:12px;font-size:17px;font-weight:600}} svg{{display:block}}</style><div class=a></div><div class=b></div><div class=h>{head}</div>"""
    with tempfile.TemporaryDirectory() as d:
        (pathlib.Path(d) / "p.html").write_text(page)
        subprocess.run([chrome, "--headless=new", "--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=4", f"--window-size={W},{H}", f"--screenshot={d}/p.png", f"{d}/p.html"], check=True, capture_output=True)
        big = Image.open(f"{d}/p.png").convert("RGB").crop((0, 0, W * 4, H * 4))
        for s in (100, 125, 150, 175, 200):
            big.resize((round(W * s / 100), round(H * s / 100)), Image.LANCZOS).save(HERE / folder / f"wizard-{s}.bmp")
