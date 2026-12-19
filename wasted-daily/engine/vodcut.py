"""Free VOD cutter (owner, Dec 17: "do all of it, full permission").

Finds the loudest reaction moments in a streamer's recent Twitch VODs and cuts ~25 s clips around them, downloading
only the HLS chunks it needs (ffmpeg can't stream through the agent proxy, so chunks are fetched with requests and
stitched locally). Each cut becomes a source + clip awaiting review, exactly like twitchdl, and gets the same
contact sheet for visual review. Approved cuts then go through `python3 -m engine house` like any clip.

Usage: python3 -m engine.vodcut --logins relio313,neekduce2 --vods 2 --per-vod 6 --sheet PATH"""
import argparse
import json
import re
import subprocess
from pathlib import Path

import numpy as np
import requests

from . import config, copywriter, db, twitch

OUT = config.ROOT / "media" / "vod"


def _playlist(vod_url, fmt):
    url = subprocess.run(["yt-dlp", "-q", "--no-warnings", "-g", "-f", fmt, vod_url], capture_output=True, text=True,
                         timeout=120, check=True).stdout.strip().splitlines()[0]
    text = requests.get(url, timeout=60).text
    base = url.rsplit("/", 1)[0] + "/"
    segs, t, dur = [], 0.0, None
    for line in text.splitlines():
        if line.startswith("#EXTINF:"):
            dur = float(line[8:].split(",")[0])
        elif line and not line.startswith("#") and dur is not None:
            segs.append((t, dur, line if line.startswith("http") else base + line))
            t += dur
            dur = None
    return segs


def _fetch(segs, start, end, dest):
    pick = [s for s in segs if s[0] + s[1] > start and s[0] < end]
    dest.parent.mkdir(parents=True, exist_ok=True)
    raw = dest.with_suffix(".ts")
    with open(raw, "wb") as f:
        for _, _, u in pick:
            f.write(requests.get(u, timeout=60).content)
    off = start - pick[0][0]
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{off:.2f}", "-i", str(raw), "-t", f"{end - start:.2f}",
                    "-c", "copy", str(dest)], check=True)
    raw.unlink(missing_ok=True)
    return dest


def loud_moments(vod_url, n=6, skip_start=300, window=25, gap=90):
    """Per-second loudness of the whole VOD audio; return the n loudest non-overlapping moments (seconds)."""
    segs = _playlist(vod_url, "Audio_Only")
    total = segs[-1][0] + segs[-1][1]
    # stream chunks straight into ffmpeg: no multi-GB temp file on disk
    from concurrent.futures import ThreadPoolExecutor
    proc = subprocess.Popen(["ffmpeg", "-v", "error", "-f", "mpegts", "-i", "pipe:0", "-ac", "1", "-ar", "8000",
                             "-f", "s16le", "pipe:1"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    import threading
    out = []
    t = threading.Thread(target=lambda: out.append(proc.stdout.read())); t.start()
    with ThreadPoolExecutor(16) as ex:
        for chunk in ex.map(lambda s: requests.get(s[2], timeout=60).content, segs):
            proc.stdin.write(chunk)
    proc.stdin.close(); t.join(); proc.wait()
    pcm = out[0]
    a = np.frombuffer(pcm, dtype=np.int16).astype(np.float32)
    sec = a[: len(a) // 8000 * 8000].reshape(-1, 8000)
    rms = np.sqrt((sec ** 2).mean(axis=1))
    # loudness relative to the surrounding minute: a reaction spike, not just a loud stretch
    base = np.convolve(rms, np.ones(60) / 60, mode="same") + 1
    score = rms / base
    order = np.argsort(-score)
    picks = []
    for i in order:
        if i < skip_start or i > len(score) - window:
            continue
        if all(abs(i - p) > gap for p in picks):
            picks.append(int(i))
        if len(picks) >= n:
            break
    return sorted(picks), total


def cut(con, login, vods=2, per_vod=6, days=7):
    u = twitch._get("users", login=login)[0]
    used = {r["rights_proof"] for r in con.execute("SELECT rights_proof FROM sources")}
    made = []
    gta = [v for v in twitch._get("videos", user_id=u["id"], type="archive", first=10)
           if re.search(r"gta|grand theft|vice city|leonida", v["title"], re.I)]   # GTA streams only (Dec 19)
    for v in gta[:vods]:
        live = twitch._get("streams", user_id=u["id"])
        if live and v is twitch._get("videos", user_id=u["id"], type="archive", first=1)[0]:
            continue                                   # newest VOD of a live channel is still recording
        try:
            moments, _ = loud_moments(v["url"], n=per_vod)
            segs = _playlist(v["url"], "720p60/720p30/720p/best")
        except Exception as e:
            db.log(con, "vodcut", f"VOD read failed {v['url']}: {e}", level="warn")
            continue
        for m in moments:
            start, end = max(0, m - 17), m + 8                       # build-up before the spike, payoff after
            key = f"{v['url']}?t={start}"
            if key in used:
                continue
            f = _fetch(segs, start, end, OUT / f"{login}_{v['id']}_{start}.mp4")
            credit = f"{u['display_name']} (twitch.tv/{login})"
            cur = con.execute("INSERT INTO sources(path,title,creator,creator_handle,rights,rights_proof,duration,status,created_at)"
                              " VALUES(?,?,?,?,?,?,?,?,?)", (str(f), v["title"], u["display_name"], credit, "repost", key,
                                                             end - start, "processed", db.now()))
            hook = f"{u['display_name']} in GTA 6 😭"
            cur = con.execute("INSERT INTO clips(source_id,start,end,score,reasons,category,transcript,hook,path,copy_json,status,created_at)"
                              " VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                              (cur.lastrowid, 0, end - start, 0.0, json.dumps(["vod cut", f"vod:{v['id']}", f"t:{start}"]),
                               "streamer", "", hook, str(f), json.dumps(copywriter.write({"category": "streamer", "hook": hook}, credit)),
                               "awaiting_approval", db.now()))
            made.append((cur.lastrowid, f, f"{u['display_name']} @{start // 60}:{start % 60:02d}"))
        con.commit()
    db.log(con, "vodcut", f"Cut {len(made)} VOD moment(s) for {login}")
    return made


def peak_trim(f, max_sec=32, keep=25):
    """Growth plan (Dec 17): short clips win. Trim a long clip to its loudest reaction (17 s build-up + 8 s payoff)."""
    f = Path(f)
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)],
                               capture_output=True, text=True).stdout.strip() or 0)
    if dur <= max_sec:
        return f
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", str(f), "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    a = np.frombuffer(pcm, dtype=np.int16).astype(np.float32)
    sec = a[: len(a) // 8000 * 8000].reshape(-1, 8000)
    rms = np.sqrt((sec ** 2).mean(axis=1))
    lo, hi = 17, max(18, len(rms) - 8)
    peak = lo + int(np.argmax(rms[lo:hi])) if hi > lo else len(rms) // 2
    start = max(0, min(peak - 17, dur - keep))
    out = f.with_name(f.stem + "_trim.mp4")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{start:.1f}", "-i", str(f), "-t", str(keep), "-c:v", "libx264",
                    "-preset", "veryfast", "-crf", "18", "-c:a", "aac", str(out)], check=True)
    return out


def sheet(made, path):
    from PIL import Image, ImageDraw
    rows = []
    for cid, f, label in made:
        frames = []
        for t in (6, 14, 21):
            tmp = Path(f"/tmp/_vod_{cid}_{t}.jpg")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(t), "-i", str(f), "-frames:v", "1", "-vf", "scale=320:-1",
                            str(tmp)], check=False)
            if tmp.exists():
                frames.append(Image.open(tmp).convert("RGB")); tmp.unlink()
        if frames:
            row = Image.new("RGB", (960, 180), "black")
            for i, im in enumerate(frames):
                row.paste(im.resize((320, 180)), (i * 320, 0))
            ImageDraw.Draw(row).text((6, 4), f"#{cid} {label}", fill="yellow")
            rows.append(row)
    if not rows:
        return None
    out = Image.new("RGB", (960, 180 * len(rows)))
    for i, r in enumerate(rows):
        out.paste(r, (0, i * 180))
    out.save(path)
    return path


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--logins", default="relio313,neekduce2"); ap.add_argument("--vods", type=int, default=2)
    ap.add_argument("--per-vod", type=int, default=6); ap.add_argument("--sheet", default="/tmp/vod_review.jpg")
    a = ap.parse_args()
    con = db.connect()
    # disk is a fixed allowance: drop local downloads/renders older than 2 days (everything posted is hosted on GitHub)
    for d in ("twitch", "house", "vod"):
        for f in (config.ROOT / "media" / d).glob("*.mp4"):
            import time as _t
            if _t.time() - f.stat().st_mtime > 2 * 86400:
                f.unlink()
    made = []
    for login in a.logins.split(","):
        made += cut(con, login.strip(), a.vods, a.per_vod)
    for cid, f, label in made:
        print(f"#{cid} {label}")
    print("sheet:", sheet(made, a.sheet))
