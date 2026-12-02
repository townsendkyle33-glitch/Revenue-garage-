#!/usr/bin/env python3
"""For each normalized clip: find crowd-noise spikes (big plays) and make a contact
sheet of frames so the editor can see what happens. Writes analysis/report.json."""
import json, subprocess, re, pathlib, sys
root = pathlib.Path(__file__).resolve().parent.parent
work, ana = root / "work" / "vertical", root / "analysis"; ana.mkdir(exist_ok=True)

def dur(p):
    return float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",str(p)]).decode().strip() or 0)

def loudness(p):
    # momentary loudness every 0.1s from ebur128
    r = subprocess.run(["ffmpeg","-hide_banner","-nostats","-i",str(p),"-af","ebur128","-f","null","-"],capture_output=True,text=True)
    pts = [(float(t), float(m)) for t, m in re.findall(r"t:\s*([\d.]+)\s+TARGET.*?M:\s*(-?[\d.]+)", r.stderr)]
    return pts

report = {}
clips = sorted(work.glob("*.mp4"))
for c in clips:
    d = dur(c); pts = loudness(c)
    peaks = []
    if pts:
        vals = sorted(m for _, m in pts); base = vals[len(vals)//2]
        for t, m in pts:
            if m > base + 8 and all(abs(t - p["t"]) > 3 for p in peaks):
                peaks.append({"t": round(t, 1), "lufs": m, "above_median": round(m - base, 1)})
        peaks = sorted(peaks, key=lambda p: -p["above_median"])[:5]
    step = max(1.0, d / 24)  # ~24 frames per sheet
    sheet = ana / f"{c.stem}_sheet.jpg"
    subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-i",str(c),"-vf",
        f"fps=1/{step},scale=270:-2,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='%{{pts\\:hms}}':x=6:y=6:fontsize=20:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=6x4",
        "-frames:v","1",str(sheet)])
    report[c.stem] = {"duration": round(d, 1), "crowd_peaks": peaks, "sheet": str(sheet.relative_to(root)), "sheet_step_s": round(step, 2)}
    print(f"{c.stem}: {d:.1f}s, peaks at {[p['t'] for p in peaks]}")
(ana / "report.json").write_text(json.dumps(report, indent=2))
