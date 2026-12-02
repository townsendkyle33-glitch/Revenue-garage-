#!/usr/bin/env python3
"""Render the highlight video from edl.json.
Segments -> cut/slow-mo/caption -> crossfaded together -> title + end cards ->
audio mix (game sound + music + voiceover, with music/game sound ducked under the voice)."""
import json, subprocess, pathlib, sys, tempfile
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from framing import find_raw, probe, fit_filter, pre_filter
root = pathlib.Path(__file__).resolve().parent.parent
import argparse
ap = argparse.ArgumentParser(); ap.add_argument("edl", nargs="?", default="edl.json")
ap.add_argument("--format", choices=["vertical", "horizontal"]); ap.add_argument("--output")
args = ap.parse_args()
edl = json.loads((root / args.edl).read_text())
if args.format: edl["format"] = args.format
if args.output: edl["output"] = args.output
FMT = edl.get("format", "vertical")
W, H = (1080, 1920) if FMT == "vertical" else (1920, 1080)
BOLD = str(root / "fonts" / (edl.get("font", "BebasNeue-Regular") + ".ttf"))
RED = edl.get("accent", "0xE4002B")
SCALE = edl.get("font_scale", 1.45)  # condensed sports fonts need to be larger than DejaVu
seg_dir = root / "work" / ("segments_" + pathlib.Path(edl.get("output", "highlight.mp4")).stem); seg_dir.mkdir(parents=True, exist_ok=True)
XF = edl.get("crossfade", 0.35)
BEAT = 60.0 / edl["bpm"] if edl.get("bpm") else None
def snap(d):
    """With a bpm set, stretch/trim a part so every cut lands on a beat (whole beats + crossfade)."""
    if not BEAT: return d
    return max(1, round((d - XF) / BEAT)) * BEAT + XF

def run(cmd): subprocess.run(cmd, check=True)
def dur(p): return float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",str(p)]).decode())
def textfile(s):
    f = tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, dir=seg_dir); f.write(s); f.close(); return f.name
def caption_filter(text, size, y, start=0.2, color="white"):
    size = int(size * SCALE)
    return (f"drawtext=fontfile={BOLD}:textfile='{textfile(text.upper())}':fontsize={size}:fontcolor={color}:"
            f"borderw=4:bordercolor=black@0.8:x=(w-text_w)/2:y={y}:alpha='min(1,max(0,(t-{start})*3))'")

def card(name, text, sub, d):
    d = snap(d)
    out = seg_dir / f"{name}.mp4"
    vf = [caption_filter(text, int(W*0.075), "(h/2)-text_h", 0.3)]
    if sub: vf.append(caption_filter(sub, int(W*0.042), "(h/2)+40", 0.8, RED))
    run(["ffmpeg","-hide_banner","-loglevel","error","-y","-f","lavfi","-i",f"color=c=0x0b0b0b:s={W}x{H}:r=30:d={d}",
         "-f","lavfi","-i","anullsrc=r=48000:cl=stereo","-t",str(d),"-vf",",".join(vf)+",format=yuv420p",
         "-c:v","libx264","-preset","veryfast","-crf","18","-c:a","aac","-b:a","192k",str(out)])
    return out

def segment(i, s):
    """Cut straight from the original file: stabilize + frame only the chosen moment."""
    out = seg_dir / f"seg{i:03d}.mp4"; sp = s.get("speed", 1.0)
    s = dict(s); s["out"] = s["in"] + snap((s["out"] - s["in"]) / sp) * sp
    src = find_raw(s["clip"]); info = probe(src)
    cut = ["-ss", str(s["in"]), "-to", str(s["out"]), "-i", str(src)]
    trf = None
    if s.get("stabilize", True):
        trf = str(seg_dir / f"seg{i:03d}.trf")
        run(["ffmpeg","-hide_banner","-loglevel","error","-y",*cut,"-vf",pre_filter(info)+f",vidstabdetect=shakiness=6:accuracy=12:result={trf}","-f","null","-"])
    post = [f"setpts=PTS/{sp}"]
    if s.get("zoom"):  # punch-in, e.g. 1.3
        z = s["zoom"]; post.append(f"scale=iw*{z}:-2,crop={W}:{H}")
    if s.get("caption"): post.append(caption_filter(s["caption"], int(W*0.055), "h*0.74"))
    if s.get("sub"): post.append(caption_filter(s["sub"], int(W*0.036), f"h*0.74+{int(W*0.055*SCALE)+8}", 0.5, RED))
    post.append("format=yuv420p")
    fc = fit_filter(info, W, H, trf).replace("[v]", "[f]") + ";[f]" + ",".join(post) + "[v]"
    vol = s.get("volume", 1.0)
    if info["audio"]:
        amap = ["-map", "0:a:0", "-af", f"atempo={max(0.5, min(2.0, sp))},volume={vol}"]
    else:
        cut += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]; amap = ["-map", "1:a", "-shortest"]
    run(["ffmpeg","-hide_banner","-loglevel","error","-y",*cut,"-filter_complex",fc,"-map","[v]",*amap,"-r","30",
         "-c:v","libx264","-preset","veryfast","-crf","18","-c:a","aac","-ar","48000","-ac","2","-b:a","192k",str(out)])
    return out

parts = []
if edl.get("title"): parts.append(card("title", edl["title"]["text"], edl["title"].get("sub"), edl["title"].get("dur", 3)))
for i, s in enumerate(edl["segments"]):
    print(f"segment {i+1}/{len(edl['segments'])}: {s['clip']} {s['in']}-{s['out']}"); parts.append(segment(i, s))
if edl.get("end"): parts.append(card("end", edl["end"]["text"], edl["end"].get("sub"), edl["end"].get("dur", 4)))

# crossfade everything together
inputs, fc, durs = [], [], [dur(p) for p in parts]
for p in parts: inputs += ["-i", str(p)]
vl, al, off = "[0:v]", "[0:a]", 0.0
for k in range(1, len(parts)):
    off += durs[k-1] - XF
    fc.append(f"{vl}[{k}:v]xfade=transition=fade:duration={XF}:offset={off:.3f}[v{k}]")
    fc.append(f"{al}[{k}:a]acrossfade=d={XF}[a{k}]")
    vl, al = f"[v{k}]", f"[a{k}]"
total = sum(durs) - XF * (len(parts) - 1)

# audio mix
n = len(parts); game = edl.get("game_audio_level", 0.7)
fc.append(f"{al}volume={game}[game]")
mix = ["[game]"]
if edl.get("music"):
    inputs += ["-stream_loop","-1","-i",str(root/edl["music"])]
    fc.append(f"[{n}:a]atrim=0:{total},afade=t=in:d=1,afade=t=out:st={total-2.5}:d=2.5,volume={edl.get('music_level',0.35)}[mus]")
    mix.append("[mus]"); n += 1
if edl.get("voiceover"):
    delay = int(edl.get("voiceover_start", 1.0) * 1000)
    inputs += ["-i", str(root/edl["voiceover"])]
    fc.append(f"[{n}:a]adelay={delay}|{delay},apad,atrim=0:{total},volume={edl.get('voiceover_level',1.4)},asplit[vo][key]")
    fc.append(f"{''.join(mix)}amix=inputs={len(mix)}:normalize=0[bed]")
    fc.append("[bed][key]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[ducked]")
    fc.append("[ducked][vo]amix=inputs=2:normalize=0[pre]")
else:
    fc.append(f"{''.join(mix)}amix=inputs={len(mix)}:normalize=0[pre]")
fc.append("[pre]loudnorm=I=-14:TP=-1.5:LRA=11[aout]")

out = root / "output" / edl.get("output", "highlight.mp4"); out.parent.mkdir(exist_ok=True)
run(["ffmpeg","-hide_banner","-loglevel","error","-y",*inputs,"-filter_complex",";".join(fc),
     "-map",vl,"-map","[aout]","-t",f"{total:.3f}","-c:v","libx264","-preset","medium","-crf","19",
     "-c:a","aac","-b:a","192k","-movflags","+faststart",str(out)])
print(f"wrote {out} ({total:.1f}s)")
