#!/usr/bin/env python3
"""Fast scan of every clip in raw/ (no full re-encode): crowd-noise spikes, date, shape,
and a low-res contact sheet so the editor can see what happens. Writes analysis/report.json.
Already-scanned clips are skipped, so run it after every batch."""
import json, re, subprocess, sys
sys.path.insert(0, str(__import__("pathlib").Path(__file__).parent))
from framing import root, raw_clips, probe
ana = root / "analysis"; ana.mkdir(exist_ok=True)
rp = ana / "report.json"
report = json.loads(rp.read_text()) if rp.exists() else {}
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

def loudness(p):
    r = subprocess.run(["ffmpeg","-hide_banner","-nostats","-i",str(p),"-vn","-af","ebur128","-f","null","-"],capture_output=True,text=True)
    return [(float(t), float(m)) for t, m in re.findall(r"t:\s*([\d.]+)\s+TARGET.*?M:\s*(-?[\d.]+)", r.stderr)]

for c in raw_clips():
    if c.stem in report: continue
    info = probe(c); d = info["dur"]; peaks = []
    pts = loudness(c) if info["audio"] else []
    if pts:
        base = sorted(m for _, m in pts)[len(pts)//2]
        for t, m in sorted(pts, key=lambda x: -x[1]):
            if m > base + 8 and all(abs(t - p["t"]) > 3 for p in peaks):
                peaks.append({"t": round(t, 1), "above_median_db": round(m - base, 1)})
            if len(peaks) == 5: break
    n = min(24, max(6, int(d)))
    step = d / n
    sheet = ana / f"{c.stem}_sheet.jpg"
    subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-skip_frame","nokey" if d > 60 else "default","-i",str(c),"-vf",
        f"fps=1/{step:.3f},scale=-2:320,drawtext=fontfile={FONT}:text='%{{pts\\:hms}}':x=6:y=6:fontsize=18:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=8x3",
        "-frames:v","1",str(sheet)])
    report[c.stem] = {"duration": round(d, 1), "created": info["created"], "size": f"{info['w']}x{info['h']}",
                      "crowd_peaks": peaks, "sheet": str(sheet.relative_to(root))}
    print(f"{c.stem}: {d:.1f}s {info['w']}x{info['h']} {info['created'][:10]} peaks={[p['t'] for p in peaks]}")
    rp.write_text(json.dumps(report, indent=2))
