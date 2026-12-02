"""Shared helpers: find a raw clip, and build the stabilize + fit-to-frame filter for it."""
import json, pathlib, subprocess
root = pathlib.Path(__file__).resolve().parent.parent
EXTS = {".mp4", ".mov", ".m4v", ".avi", ".mkv", ".hevc", ".3gp"}

def raw_clips():
    return sorted(p for p in (root / "raw").iterdir() if p.suffix.lower() in EXTS)

def find_raw(stem):
    for p in raw_clips():
        if p.stem == stem: return p
    raise FileNotFoundError(stem)

def probe(p):
    j = json.loads(subprocess.check_output(["ffprobe","-v","error","-print_format","json","-show_streams","-show_format",str(p)]))
    v = next(s for s in j["streams"] if s["codec_type"] == "video")
    w, h = v["width"], v["height"]
    rot = abs(int(next((d.get("rotation", 0) for d in v.get("side_data_list", []) if "rotation" in d), 0)))
    if rot in (90, 270): w, h = h, w
    has_audio = any(s["codec_type"] == "audio" and s.get("codec_name") not in (None, "unknown") for s in j["streams"])
    transfer = v.get("color_transfer", "")
    return {"w": w, "h": h, "hdr": transfer in ("arib-std-b67", "smpte2084"), "dur": float(j["format"]["duration"]), "audio": has_audio,
            "created": j["format"].get("tags", {}).get("creation_time", "")}

TONEMAP = ("zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:desat=0,"
           "zscale=t=bt709:m=bt709:r=tv,format=yuv420p")

def pre_filter(info):
    """iPhone and Meta glasses shoot HDR (HLG). Convert to standard video first:
    keeps colors right on social apps and stops vid.stab from garbling the chroma."""
    return (TONEMAP if info.get("hdr") else "format=yuv420p")

def fit_filter(info, W, H, stab_trf=None):
    """Return a filtergraph [0:v] -> [v] that stabilizes (optional) and fits the clip to WxH.
    Close aspect ratios (e.g. Meta glasses 3:4 into 9:16) crop-fill; far ones get a blurred fill."""
    s, t = info["w"] / info["h"], W / H
    keep = min(s, t) / max(s, t)
    pre = pre_filter(info) + ","
    if stab_trf: pre += f"vidstabtransform=input={stab_trf}:smoothing=20:zoom=4:optzoom=0,unsharp=5:5:0.6,"
    if keep >= 0.70:
        return f"[0:v]{pre}scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},fps=30,format=yuv420p[v]"
    return (f"[0:v]{pre}split[a][b];[a]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
            f"boxblur=30:5,eq=brightness=-0.08[bg];[b]scale={W}:{H}:force_original_aspect_ratio=decrease[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2,fps=30,format=yuv420p[v]")
