# Read every headline back from the rendered page with OCR at 4x.
#   python tools/ocr-check.py
# Needs rapidocr-onnxruntime, opencv-python and ImageMagick. Dev check only;
# the page build itself stays stdlib-only.
import difflib
import json
import re
import subprocess
import sys
from pathlib import Path

import cv2
from rapidocr_onnxruntime import RapidOCR

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output"
SRC = OUT / "entry.png"
BIG = OUT / "entry@4x.png"
RECTS = OUT / "headlines.json"
SCALE = 4


def norm(s):
    return re.sub(r"[^a-z0-9]+", "", s.lower())


def main():
    if not SRC.exists():
        sys.exit("missing output/entry.png; run: node main.ts")
    subprocess.run(
        ["magick", str(SRC), "-filter", "Mitchell", "-resize", f"{SCALE * 100}%", str(BIG)],
        check=True,
    )
    recs = json.loads(RECTS.read_text(encoding="utf-8"))
    if len(recs) != 24:
        sys.exit(f"expected 24 headlines, got {len(recs)}")
    engine = RapidOCR()
    res, _ = engine(str(BIG))
    # one full-page pass, then assign each OCR box to the nearest rendered line
    lines = []
    for hi, r in enumerate(recs):
        for li, ln in enumerate(r["lines"]):
            lines.append({"hi": hi, "li": li, "ln": ln, "texts": []})
    for item in res:
        pts = item[0]
        x0 = min(p[0] for p in pts) / SCALE
        x1 = max(p[0] for p in pts) / SCALE
        y0 = min(p[1] for p in pts) / SCALE
        y1 = max(p[1] for p in pts) / SCALE
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        best, bestd = None, 1e9
        for line in lines:
            ln = line["ln"]
            if cx < ln["x"] - 4 or cx > ln["x"] + ln["w"] + 4:
                continue
            d = abs(cy - (ln["y"] + ln["h"] / 2))
            if d < ln["h"] * 0.9 + 2 and d < bestd:
                best, bestd = line, d
        if best is not None:
            best["texts"].append((x0, item[1]))
    bad = 0
    for r in recs:
        parts = []
        for line in (l for l in lines if l["hi"] == recs.index(r)):
            parts.extend(t for _, t in sorted(line["texts"]))
        seen = " ".join(parts)
        want = norm(r["text"])
        got = norm(seen)
        contained = want in got
        ratio = difflib.SequenceMatcher(None, want, got).ratio()
        ok = contained or ratio >= 0.80
        if not ok:
            bad += 1
        score = "1.000(sub)" if contained else f"{ratio:.3f}"
        print(f"{'PASS' if ok else 'FAIL'} {score}  want={r['text']!r}  ocr={seen!r}")
    print(f"ocr headlines: {len(recs) - bad}/{len(recs)} at {SCALE}x, threshold 0.80")
    if bad:
        sys.exit(1)


if __name__ == "__main__":
    main()
