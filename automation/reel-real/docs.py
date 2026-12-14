"""Helpers for the real-material reel that need PyMuPDF or Pillow.

    python docs.py extract <pdf> <outdir> [maxPages]
        words.json: {"pages": n, "text": bool, "words": {"1": {"w": W, "h": H, "words": [[x0,y0,x1,y1,text,block,line], ...]}}}
        at 4x scale, so the boxes match the page images `render` makes.
    python docs.py render <pdf> <outdir> <page>
        page<N>.png, grayscale, 4x.
    python docs.py render <pdf> <outdir> <page> covered
        page<N>-covered.png: the same page with personal identifiers (see `shot`) covered, for a
        picture that shows the whole page.
    python docs.py interest <pdf> <outdir> <pages>
        JSON [{page, redaction, ink, words, score}] for the pages ("1-60", "3,5,9" or "all"), read
        beside the words.json `extract` left in <outdir>. redaction: the share of the page in solid
        black rectangles wider than 60 px (at 4x); ink: the share of the page's dark pixels outside
        every OCR word box (stamps, handwriting); words: OCR words on the page;
        score = 3 * redaction + 2 * ink + 0.2 if it is the first page.
    python docs.py shot <spec.json>
        One shot of a real document: the page, a slow push-in, and a marker that sweeps across
        the words the narration reads. Personal identifiers on the page (date of birth, Social
        Security number) are covered before anything is drawn.
    python docs.py sharp <video> <out.json>
        Per-frame sharpness and border darkness of a short clip, for picking its clean frames.
"""
import json
import os
import re
import subprocess
import sys

W, H, FPS = 1080, 1920, 30
PAPER = (218, 211, 197)
INK = (22, 22, 24)
TAPE = (244, 194, 13)
SCALE = 4


def extract(pdf, outdir, max_pages=60):
    import pymupdf
    os.makedirs(outdir, exist_ok=True)
    doc = pymupdf.open(pdf)
    out = {"pages": doc.page_count, "text": False, "words": {}}
    for i, page in enumerate(doc):
        if i >= max_pages:
            break
        ws = page.get_text("words")
        if ws:
            out["text"] = True
        out["words"][str(i + 1)] = {
            "w": page.rect.width * SCALE, "h": page.rect.height * SCALE,
            "words": [[round(w[0] * SCALE, 1), round(w[1] * SCALE, 1), round(w[2] * SCALE, 1), round(w[3] * SCALE, 1), w[4], w[5], w[6]] for w in ws],
        }
    with open(os.path.join(outdir, "words.json"), "w", encoding="utf-8") as f:
        json.dump(out, f)
    print(json.dumps({"pages": out["pages"], "text": out["text"]}))


def render(pdf, outdir, pno, covered=False):
    import pymupdf
    doc = pymupdf.open(pdf)
    pix = doc[pno - 1].get_pixmap(matrix=pymupdf.Matrix(SCALE, SCALE), colorspace=pymupdf.csGRAY)
    os.makedirs(outdir, exist_ok=True)
    if not covered:
        pix.save(os.path.join(outdir, f"page{pno}.png"))
        return
    from PIL import Image, ImageDraw
    img = Image.frombytes("L", (pix.width, pix.height), pix.samples)
    words = json.load(open(os.path.join(outdir, "words.json"), encoding="utf-8"))["words"].get(str(pno), {}).get("words", [])
    dr = ImageDraw.Draw(img)
    for x0, y0, x1, y1 in redactions(words):
        dr.rectangle((x0 - 8, y0 - 6, x1 + 8, y1 + 6), fill=INK[0])
    img.save(os.path.join(outdir, f"page{pno}-covered.png"))


ID_LABEL = re.compile(r"^(dob|d\.o\.b\.?|ssn|soc\.?|social|birth|born|dl|dl#|oln|license)[:#]?$", re.I)
ID_VALUE = re.compile(r"(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|(\d{3}-?\d{2}-?\d{4})|([xX)(O0]{2,}-)", re.I)


def redactions(words):
    """Boxes over personal identifiers: a value after a DOB or SSN label, or one that looks like
    an SSN anywhere."""
    boxes = []
    for i, w in enumerate(words):
        t = w[4]
        if ID_LABEL.match(t.strip()):
            # The rest of that printed line.
            for v in words[i + 1:i + 6]:
                if (v[5], v[6]) != (w[5], w[6]):
                    break
                boxes.append(v[:4])
        elif re.search(r"\d{3}-\d{2}-\d{4}", t) or re.search(r"[xX)(O]{2,}-[xX)(O]{2,}-\d{3,4}", t):
            boxes.append(w[:4])
    return boxes


def page_list(spec, total):
    if spec == "all":
        return list(range(1, total + 1))
    out = []
    for part in spec.split(","):
        a, _, b = part.partition("-")
        out.extend(range(int(a), int(b or a) + 1))
    return [p for p in out if 1 <= p <= total]


def interest(pdf, outdir, spec):
    """How much a page has to look at: redaction bars, stamps and handwriting. Pages are rendered at
    4x like the images the shots use, so word boxes line up and 60 px means the same everywhere."""
    import numpy as np
    import pymupdf
    words = json.load(open(os.path.join(outdir, "words.json"), encoding="utf-8"))["words"]
    doc = pymupdf.open(pdf)
    out = []
    for pno in page_list(spec, doc.page_count):
        pix = doc[pno - 1].get_pixmap(matrix=pymupdf.Matrix(SCALE, SCALE), colorspace=pymupdf.csGRAY)
        a = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
        h, w = a.shape
        ws = words.get(str(pno), {}).get("words", [])
        # Solid black rectangles: runs of near-black wider than 60 px that touch neither side of the
        # scan (a black scan edge is not a redaction), at least 12 px tall, clear of the top and bottom.
        black = a < 60
        mask = np.zeros_like(black)
        d = np.diff(np.pad(black.astype(np.int8), ((0, 0), (1, 1))), axis=1)
        rs, cs = np.nonzero(d == 1)
        _, ce = np.nonzero(d == -1)
        for r, c0, c1 in zip(rs, cs, ce):
            if c1 - c0 > 60 and c0 > 0 and c1 < w:
                mask[r, c0:c1] = True
        edge = int(h * 0.02)
        mask[:edge] = False
        mask[h - edge:] = False
        v = np.diff(np.pad(mask.astype(np.int8), ((1, 1), (0, 0))), axis=0)
        # Column by column (transposed), so the k-th start and end of a run are in the same column.
        cs, rs = np.nonzero(v.T == 1)
        _, re_ = np.nonzero(v.T == -1)
        tall = np.zeros_like(mask)
        for c, r0, r1 in zip(cs, rs, re_):
            if r1 - r0 >= 12:
                tall[r0:r1, c] = True
        redaction = float(tall.sum()) / (h * w)
        # Ink the OCR did not read, inside the page margin and outside the redactions.
        dark = a < 110
        dark &= ~tall
        mx, my = int(w * 0.03), int(h * 0.03)
        dark[:my] = False
        dark[h - my:] = False
        dark[:, :mx] = False
        dark[:, w - mx:] = False
        inbox = np.zeros_like(dark)
        for x0, y0, x1, y1, *_ in ws:
            inbox[max(0, int(y0) - 4):int(y1) + 4, max(0, int(x0) - 4):int(x1) + 4] = True
        total = int(dark.sum())
        ink = float((dark & ~inbox).sum()) / total if total >= 0.003 * h * w else 0.0
        score = 3 * redaction + 2 * ink + (0.2 if pno == 1 else 0)
        out.append({"page": pno, "redaction": round(redaction, 4), "ink": round(ink, 3), "words": len(ws), "score": round(score, 4)})
    print(json.dumps(out))


def ease(t):
    return 2 * t * t if t < 0.5 else 1 - (-2 * t + 2) ** 2 / 2


def shot(spec_file):
    from PIL import Image, ImageChops, ImageDraw, ImageFilter
    spec = json.load(open(spec_file, encoding="utf-8"))
    words = json.load(open(spec["words"], encoding="utf-8"))["words"][str(spec["page"])]["words"]
    gray = Image.open(spec["image"]).convert("L")
    page = Image.merge("RGB", [gray.point(lambda v, a=a, b=b: int(a + (b - a) * v / 255)) for a, b in zip(INK, PAPER)])
    dr = ImageDraw.Draw(page)
    for x0, y0, x1, y1 in redactions(words):
        dr.rectangle((x0 - 8, y0 - 6, x1 + 8, y1 + 6), fill=INK)
    pw, ph = page.size
    runs = []
    for a, b in spec.get("hl", []):
        by_line = {}
        for w in words[a:b + 1]:
            by_line.setdefault((w[5], w[6]), []).append(w)
        for ws in sorted(by_line.values(), key=lambda ws: (min(w[1] for w in ws), min(w[0] for w in ws))):
            x0 = min(w[0] for w in ws) - 10
            x1 = max(w[2] for w in ws) + 10
            y0 = min(w[1] for w in ws)
            y1 = max(w[3] for w in ws)
            mid = (y0 + y1) / 2
            hh = max(52, (y1 - y0) + 14)
            runs.append((x0, mid - hh / 2, x1, mid + hh / 2))
    total_w = sum(r[2] - r[0] for r in runs) or 1
    n = round(spec["dur"] * FPS)
    os.makedirs(spec["frames"], exist_ok=True)
    PAD = 3000
    pad = Image.new("RGB", (pw + 2 * PAD, ph + 2 * PAD), (8, 8, 9))
    pad.paste(page, (PAD, PAD))
    vignette = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(vignette)
    d.ellipse((-W * 0.35, -H * 0.2, W * 1.35, H * 1.2), fill=255)
    vignette = vignette.filter(ImageFilter.GaussianBlur(220)).point(lambda v: int(40 + v * 215 / 255))
    dark = Image.new("RGB", (W, H), (6, 6, 7))
    A, B = spec["camA"], spec["camB"]
    for f in range(n):
        e = ease(f / max(1, n - 1))
        cx = A[0] + (B[0] - A[0]) * e
        cy = A[1] + (B[1] - A[1]) * e
        sc = A[2] + (B[2] - A[2]) * e
        # The page fills the frame: never so wide, or so near an edge, that the dark pad shows.
        sc = max(sc, W / pw, H / ph)
        cw, chh = W / sc, H / sc
        cx = min(max(cx, cw / 2), pw - cw / 2)
        cy = min(max(cy, chh / 2), ph - chh / 2)
        box = (cx - cw / 2 + PAD, cy - chh / 2 + PAD, cx + cw / 2 + PAD, cy + chh / 2 + PAD)
        frame = pad.resize((W, H), Image.LANCZOS, box=box)
        ht = (f / FPS - spec.get("hlStart", 0.4)) / max(0.05, spec.get("hlDur", 1.2))
        if runs and ht > 0:
            reach = min(1.0, ht) * total_w
            mark = Image.new("RGB", (W, H), (255, 255, 255))
            md = ImageDraw.Draw(mark)
            for x0, y0, x1, y1 in runs:
                if reach <= 0:
                    break
                xe = min(x1, x0 + reach)
                reach -= (x1 - x0)
                md.rectangle(((x0 + PAD - box[0]) * sc, (y0 + PAD - box[1]) * sc, (xe + PAD - box[0]) * sc, (y1 + PAD - box[1]) * sc), fill=TAPE)
            frame = ImageChops.multiply(frame, mark)
        frame = Image.composite(frame, dark, vignette)
        frame.save(os.path.join(spec["frames"], f"{f:04d}.png"))
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", os.path.join(spec["frames"], "%04d.png"),
                    "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", spec["out"]], check=True)
    print(json.dumps({"out": spec["out"], "frames": n}))


def sharp(video, out):
    """Sharpness (mean edge strength) and border darkness for every frame, at most 900 frames."""
    from PIL import Image, ImageFilter, ImageStat
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate",
                        "-of", "json", video], capture_output=True, text=True, check=True)
    st = json.loads(r.stdout)["streams"][0]
    w, h = st["width"], st["height"]
    sw = 320
    sh = max(2, int(round(h * sw / w / 2)) * 2)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", video, "-frames:v", "900", "-vf", f"scale={sw}:{sh}", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                         capture_output=True, check=True).stdout
    size = sw * sh
    frames = []
    prev = None
    for k in range(len(raw) // size):
        im = Image.frombytes("L", (sw, sh), raw[k * size:(k + 1) * size])
        edges = ImageStat.Stat(im.filter(ImageFilter.FIND_EDGES)).mean[0]
        mean = ImageStat.Stat(im).mean[0]
        bw = max(2, sw // 40)
        border = min(ImageStat.Stat(im.crop((0, 0, bw, sh))).mean[0], ImageStat.Stat(im.crop((sw - bw, 0, sw, sh))).mean[0],
                     ImageStat.Stat(im.crop((0, 0, sw, bw))).mean[0], ImageStat.Stat(im.crop((0, sh - bw, sw, sh))).mean[0])
        diff = 0.0
        if prev is not None:
            from PIL import ImageChops
            diff = ImageStat.Stat(ImageChops.difference(im, prev)).mean[0]
        frames.append({"edges": round(edges, 2), "mean": round(mean, 1), "border": round(border, 1), "diff": round(diff, 2)})
        prev = im
    fr = st["r_frame_rate"].split("/")
    fps = float(fr[0]) / float(fr[1] or 1)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"fps": fps, "w": w, "h": h, "frames": frames}, f)
    print(json.dumps({"frames": len(frames), "fps": fps}))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cmd = sys.argv[1]
    if cmd == "extract":
        extract(sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 60)
    elif cmd == "render":
        render(sys.argv[2], sys.argv[3], int(sys.argv[4]), len(sys.argv) > 5 and sys.argv[5] == "covered")
    elif cmd == "interest":
        interest(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == "shot":
        shot(sys.argv[2])
    elif cmd == "sharp":
        sharp(sys.argv[2], sys.argv[3])
    else:
        raise SystemExit(f"unknown command {cmd}")
