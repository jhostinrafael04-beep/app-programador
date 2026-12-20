import hashlib
import math
import os
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

SIZES = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]

THEMES = {
    "programacion": ("#06131F", "#0C2338", "#38BDF8", "#0EA5E9", "code"),
    "guardian": ("#071A14", "#0C2D22", "#34D399", "#10B981", "shield"),
    "finanzas": ("#151408", "#2B270B", "#FBBF24", "#F59E0B", "chart"),
    "datos": ("#0B1224", "#172554", "#60A5FA", "#3B82F6", "database"),
    "automatizacion": ("#140E26", "#271A47", "#A78BFA", "#8B5CF6", "gear"),
    "chat": ("#081B1D", "#0E3438", "#2DD4BF", "#14B8A6", "chat"),
    "multimedia": ("#200A19", "#3B122E", "#F472B6", "#EC4899", "wave"),
    "juego": ("#201109", "#3D2010", "#FB923C", "#F97316", "diamond"),
    "seguridad": ("#071A14", "#0C2D22", "#34D399", "#10B981", "shield"),
}

FALLBACK_PALETTES = [
    ("#0B1324", "#152340", "#38BDF8", "#0284C7"),
    ("#140E24", "#231942", "#C084FC", "#9333EA"),
    ("#081C18", "#0F332B", "#2DD4BF", "#0D9488"),
    ("#1E120A", "#382112", "#FBBF24", "#D97706"),
    ("#1F0C18", "#38142B", "#FB7185", "#E11D48"),
    ("#0D1812", "#172E22", "#4ADE80", "#16A34A"),
]


def hex_rgb(value: str):
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def detect_theme(text: str):
    t = text.lower()
    if any(k in t for k in ("app-program", "panal dev", "codigo", "código", "code", "ide", "dev", "editor", "program")):
        return THEMES["programacion"]
    if any(k in t for k in ("guardian", "guardián", "centinela", "antivirus", "monitor", "firewall", "seguridad", "security")):
        return THEMES["guardian"]
    if any(k in t for k in ("finanza", "contab", "banco", "factura", "venta", "precio", "stock", "chart", "report")):
        return THEMES["finanzas"]
    if any(k in t for k in ("dato", "data", "sql", "base", "db", "archivo", "backup", "nube")):
        return THEMES["datos"]
    if any(k in t for k in ("auto", "bot", "flujo", "workflow", "tarea", "cron", "script")):
        return THEMES["automatizacion"]
    if any(k in t for k in ("chat", "mensaje", "correo", "mail", "msg", "social", "asistente")):
        return THEMES["chat"]
    if any(k in t for k in ("audio", "video", "musica", "música", "imagen", "foto", "media")):
        return THEMES["multimedia"]
    if any(k in t for k in ("juego", "game", "arcade", "3d", "puzzle")):
        return THEMES["juego"]
    digest = hashlib.sha256(t.encode("utf-8")).digest()
    bg1, bg2, fg1, fg2 = FALLBACK_PALETTES[digest[0] % len(FALLBACK_PALETTES)]
    return (bg1, bg2, fg1, fg2, "monogram")


def draw_gradient_bg(size: int, c1: str, c2: str):
    r1, g1, b1 = hex_rgb(c1)
    r2, g2, b2 = hex_rgb(c2)
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = img.load()
    for y in range(size):
        t = y / max(size - 1, 1)
        r = int(r1 + (r2 - r1) * t)
        g = int(g1 + (g2 - g1) * t)
        b = int(b1 + (b2 - b1) * t)
        for x in range(size):
            px[x, y] = (r, g, b, 255)
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.2), fill=255)
    img.putalpha(mask)
    return img


def draw_emblem(draw: ImageDraw.ImageDraw, size: int, kind: str, fg1: str, fg2: str, label: str):
    c1 = hex_rgb(fg1) + (255,)
    c2 = hex_rgb(fg2) + (255,)
    cx, cy = size // 2, size // 2
    w = max(14, size // 22)

    # Marco hexagonal sutil
    hex_r = size * 0.36
    hex_pts = [
        (cx + hex_r * math.cos(math.radians(60 * i - 30)), cy + hex_r * math.sin(math.radians(60 * i - 30)))
        for i in range(6)
    ]
    draw.polygon(hex_pts, outline=c2, width=max(10, size // 28))

    if kind == "code":
        draw.line([(cx - 58, cy - 68), (cx - 122, cy), (cx - 58, cy + 68)], fill=c1, width=w, joint="curve")
        draw.line([(cx + 58, cy - 68), (cx + 122, cy), (cx + 58, cy + 68)], fill=c1, width=w, joint="curve")
        draw.line([(cx + 22, cy - 86), (cx - 22, cy + 86)], fill=c2, width=w - 2)
    elif kind == "shield":
        pts = [
            (cx, cy - 126),
            (cx + 106, cy - 82),
            (cx + 90, cy + 44),
            (cx, cy + 132),
            (cx - 90, cy + 44),
            (cx - 106, cy - 82),
        ]
        draw.polygon(pts, outline=c1, width=w)
        draw.ellipse([cx - 38, cy - 38, cx + 38, cy + 38], outline=c1, width=max(8, w - 4))
        draw.ellipse([cx - 16, cy - 16, cx + 16, cy + 16], fill=c1)
    elif kind == "chart":
        draw.rounded_rectangle([cx - 98, cy + 14, cx - 50, cy + 92], radius=10, fill=c2)
        draw.rounded_rectangle([cx - 24, cy - 42, cx + 24, cy + 92], radius=10, fill=c1)
        draw.rounded_rectangle([cx + 50, cy - 92, cx + 98, cy + 92], radius=10, fill=c1)
    elif kind == "database":
        draw.ellipse([cx - 94, cy - 98, cx + 94, cy - 48], outline=c1, width=w)
        draw.arc([cx - 94, cy - 26, cx + 94, cy + 24], 0, 180, fill=c1, width=w)
        draw.arc([cx - 94, cy + 44, cx + 94, cy + 94], 0, 180, fill=c1, width=w)
        draw.line([(cx - 94, cy - 73), (cx - 94, cy + 69)], fill=c1, width=w)
        draw.line([(cx + 94, cy - 73), (cx + 94, cy + 69)], fill=c1, width=w)
    elif kind == "gear":
        for i in range(8):
            ang = math.radians(i * 45)
            x1 = cx + math.cos(ang) * 76
            y1 = cy + math.sin(ang) * 76
            x2 = cx + math.cos(ang) * 114
            y2 = cy + math.sin(ang) * 114
            draw.line([(x1, y1), (x2, y2)], fill=c1, width=w + 4)
        draw.ellipse([cx - 80, cy - 80, cx + 80, cy + 80], outline=c1, width=w)
        draw.ellipse([cx - 34, cy - 34, cx + 34, cy + 34], outline=c2, width=w - 2)
    elif kind == "chat":
        draw.rounded_rectangle([cx - 104, cy - 82, cx + 104, cy + 46], radius=34, outline=c1, width=w)
        draw.line([(cx - 46, cy + 46), (cx - 72, cy + 96), (cx + 2, cy + 46)], fill=c1, width=w)
    elif kind == "wave":
        bars = [(-88, 34), (-44, 78), (0, 112), (44, 68), (88, 36)]
        for dx, h in bars:
            draw.rounded_rectangle([cx + dx - 12, cy - h, cx + dx + 12, cy + h], radius=12, fill=c1)
    elif kind == "diamond":
        pts = [(cx, cy - 116), (cx + 116, cy), (cx, cy + 116), (cx - 116, cy)]
        draw.polygon(pts, outline=c1, width=w)
        draw.ellipse([cx - 28, cy - 28, cx + 28, cy + 28], fill=c1)
    else:
        letters = "".join(ch for ch in label.upper() if ch.isalnum())[:2] or "AP"
        try:
            font = ImageFont.truetype("arialbd.ttf", int(size * 0.3))
        except Exception:
            try:
                font = ImageFont.truetype("DejaVuSans-Bold.ttf", int(size * 0.3))
            except Exception:
                font = ImageFont.load_default()
        bbox = draw.textbbox((0, 0), letters, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        draw.text((cx - tw / 2, cy - th / 2 - bbox[1]), letters, fill=c1, font=font)


def convert_custom_icon(src_path: str, out_ico: str, out_png: str | None = None):
    img = Image.open(src_path).convert("RGBA")
    side = max(img.width, img.height)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(img, ((side - img.width) // 2, (side - img.height) // 2))
    resized = canvas.resize((512, 512), Image.Resampling.LANCZOS)
    Path(out_ico).parent.mkdir(parents=True, exist_ok=True)
    resized.save(out_ico, format="ICO", sizes=SIZES)
    if out_png:
        Path(out_png).parent.mkdir(parents=True, exist_ok=True)
        resized.save(out_png, format="PNG")


def generate_icon(name: str, description: str, out_ico: str, out_png: str | None = None):
    size = 512
    bg1, bg2, fg1, fg2, kind = detect_theme(f"{name} {description}")
    img = draw_gradient_bg(size, bg1, bg2)
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([8, 8, size - 9, size - 9], radius=int(size * 0.2), outline=hex_rgb(fg2) + (110,), width=6)
    draw_emblem(draw, size, kind, fg1, fg2, name)
    Path(out_ico).parent.mkdir(parents=True, exist_ok=True)
    img.save(out_ico, format="ICO", sizes=SIZES)
    if out_png:
        Path(out_png).parent.mkdir(parents=True, exist_ok=True)
        img.save(out_png, format="PNG")


def main():
    # Uso:
    # python generate_icon.py --name "MiApp" --desc "..." --out path.ico [--png path.png] [--custom path.png]
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--name", default="App")
    parser.add_argument("--desc", default="")
    parser.add_argument("--out", required=True)
    parser.add_argument("--png", default=None)
    parser.add_argument("--custom", default=None)
    args = parser.parse_args()

    if args.custom and os.path.isfile(args.custom):
        convert_custom_icon(args.custom, args.out, args.png)
    else:
        generate_icon(args.name, args.desc, args.out, args.png)
    print(f"OK:{args.out}")


if __name__ == "__main__":
    main()
