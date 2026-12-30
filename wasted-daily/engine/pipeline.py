"""Content pipeline agents: ingest -> detect -> render -> copy -> queue."""
import json
import shutil
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from . import buffer, config, copywriter, db, detect, media, render, transcribe


def ingest(con, path, rights, creator=None, handle=None, title=None, proof=None):
    if rights not in config.ALLOWED_RIGHTS:
        raise SystemExit(f"Refused: rights must be one of {sorted(config.ALLOWED_RIGHTS)}. "
                         "We only process footage we own, license, or that creators submit with permission.")
    if rights != "owned" and not proof:
        raise SystemExit("Refused: licensed/submission footage needs --proof (link or file of the permission).")
    src = Path(path).resolve()
    dest = config.RAW / src.name
    dest.parent.mkdir(parents=True, exist_ok=True)
    if src != dest:
        shutil.copy2(src, dest)
    cur = con.execute(
        "INSERT INTO sources(path,title,creator,creator_handle,rights,rights_proof,duration,created_at)"
        " VALUES(?,?,?,?,?,?,?,?)",
        (str(dest), title or src.stem, creator, handle, rights, proof, media.duration(dest), db.now()))
    con.commit()
    db.log(con, "ingest", f"Source #{cur.lastrowid} added ({rights}): {src.name}")
    return cur.lastrowid


def process(con, source_id):
    s = con.execute("SELECT * FROM sources WHERE id=?", (source_id,)).fetchone()
    if s["rights"] not in config.ALLOWED_RIGHTS:
        raise SystemExit("Rights gate: source not cleared")
    db.log(con, "detect", f"Transcribing + scoring source #{source_id}")
    words = transcribe.words(s["path"])
    picks = detect.pick(s["path"], words)
    db.log(con, "detect", f"Found {len(picks)} highlight(s) in source #{source_id}",
           picks=[(p["start"], p["end"], p["score"]) for p in picks])
    made = []
    for i, p in enumerate(picks, 1):
        text = transcribe.text_between(words, p["start"], p["end"])
        cat = detect.categorize(text, s["title"] or "")
        hook = copywriter.hook_for(cat, text, f"{source_id}-{i}")
        out = config.EDITS / f"s{source_id:03d}_c{i:02d}_{cat}.mp4"
        try:
            media_path = render.render(
                s["path"], out, p["start"], p["end"], hook, words, peak=p["peak"])
            status = "awaiting_approval"
        except Exception as e:  # keep going; failures are logged for the dashboard
            db.log(con, "render", f"Render failed for source #{source_id} clip {i}: {e}", level="error")
            media_path, status = None, "failed"
        clip = {"category": cat, "hook": hook}
        copy = copywriter.write(clip, s["creator_handle"])
        cur = con.execute(
            "INSERT INTO clips(source_id,start,end,score,reasons,category,transcript,hook,path,copy_json,status,created_at)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (source_id, p["start"], p["end"], p["score"], json.dumps(p["reasons"]), cat, text, hook,
             str(media_path) if media_path else None, json.dumps(copy), status, db.now()))
        made.append(cur.lastrowid)
    con.execute("UPDATE sources SET status='processed' WHERE id=?", (source_id,))
    con.commit()
    db.log(con, "render", f"Rendered {len(made)} clip(s) from source #{source_id}")
    return made


def next_slots(con, n):
    tz = ZoneInfo(config.TIMEZONE)
    taken = {r["due_at"].replace(".000Z", "Z")[:16] for r in con.execute(
        "SELECT due_at FROM posts WHERE due_at IS NOT NULL AND status NOT IN ('failed','removed','error')")}
    out, day = [], datetime.now(tz).date()
    while len(out) < n:
        for hhmm in config.DAILY_SLOTS_ET:
            h, m = map(int, hhmm.split(":"))
            t = datetime(day.year, day.month, day.day, h, m, tzinfo=tz)
            iso = t.astimezone(ZoneInfo("UTC")).isoformat().replace("+00:00", "Z")
            if t > datetime.now(tz) + timedelta(minutes=20) and iso[:16] not in taken:
                out.append(iso)
                taken.add(iso[:16])
                if len(out) == n:
                    break
        day += timedelta(days=1)
    return out


def approve(con, clip_ids):
    for cid in clip_ids:
        con.execute("UPDATE clips SET status='approved' WHERE id=? AND status='awaiting_approval'", (cid,))
    con.commit()
    db.log(con, "approval", f"Approved clips {clip_ids}")


def _youtube_channel():
    """Once the owner connects YouTube in Buffer, house clips go to Shorts too (growth plan, Dec 17)."""
    if "youtube" in config.CHANNELS:
        return True
    try:
        chans = buffer.gql("query($o:OrganizationId!){channels(input:{organizationId:$o}){id service name}}",
                           {"o": config.BUFFER_ORG})["channels"]
    except Exception:
        return False
    yt = [c for c in chans if c["service"] == "youtube"]
    if yt:
        config.CHANNELS["youtube"] = {"id": yt[0]["id"], "service": "youtube", "handle": yt[0]["name"]}
    return bool(yt)


def queue(con, platforms=("x", "instagram", "tiktok", "youtube"), limit=None, within_hours=None):
    """Send approved clips to Buffer, obeying PUBLISH_MODE."""
    if config.PUBLISH_MODE == "off":
        db.log(con, "publish", "PUBLISH_MODE=off; nothing sent", level="warn")
        return []
    clips = [c for c in con.execute("SELECT * FROM clips WHERE status='approved' ORDER BY (reasons LIKE '%topic:robbery%') DESC, (category IN ('streamer','gta6')) DESC, (EXISTS(SELECT 1 FROM sources s WHERE s.id=clips.source_id AND (s.creator_handle LIKE '%relio313%' OR s.creator_handle LIKE '%nickeh30%' OR s.creator_handle LIKE '%twitch.tv/ludwig)%' OR s.creator_handle LIKE '%cohhcarnage%'))) DESC, (EXISTS(SELECT 1 FROM sources s WHERE s.id=clips.source_id AND (s.creator_handle LIKE '%kaicenat%' OR s.creator_handle LIKE '%ishowspeed%'))) DESC, score DESC")
             if "night-stories-media" in (c["path"] or "")]     # house split format only (owner rule Nov 21)
    if not clips:
        db.log(con, "publish", "Nothing to queue (no approved clips with a public video URL)", level="warn")
        return []
    clips = clips[:limit] if limit else clips
    _youtube_channel()
    slots = next_slots(con, len(clips))
    # Owner rule (Nov 23): at most 1 IShowSpeed post per day (ET). Speed is over-reposted and gets held back.
    tz = ZoneInfo(config.TIMEZONE)
    day = lambda iso: datetime.fromisoformat(iso.replace(".000Z", "Z").replace("Z", "+00:00")).astimezone(tz).date()
    is_speed = lambda c: bool(con.execute("SELECT 1 FROM sources WHERE id=? AND lower(creator_handle) LIKE '%ishowspeed%'",
                                          (c["source_id"],)).fetchone())
    speed_days = {day(r[0]) for r in con.execute(
        "SELECT p.due_at FROM posts p JOIN clips k ON k.id=p.clip_id JOIN sources s ON s.id=k.source_id "
        "WHERE p.status IN ('scheduled','sent') AND p.due_at IS NOT NULL AND lower(s.creator_handle) LIKE '%ishowspeed%'")}
    pool, pairs = list(clips), []
    for s in slots:
        pick = next((c for c in pool if not (is_speed(c) and day(s) in speed_days)), None)
        if pick is None:
            continue
        pool.remove(pick)
        if is_speed(pick):
            speed_days.add(day(s))
        pairs.append((pick, s))
    clips, slots = [c for c, _ in pairs], [s for _, s in pairs]
    within_hours = None   # Dec 1: house clips have permanent links -> book days ahead so Buffer never runs empty
    if within_hours:   # signed media URLs expire; only use slots inside the window
        cutoff = datetime.now(ZoneInfo("UTC")) + timedelta(hours=within_hours)
        keep = [(c, s) for c, s in zip(clips, slots) if datetime.fromisoformat(s.replace("Z", "+00:00")) <= cutoff]
        clips, slots = [c for c, _ in keep], [s for _, s in keep]
    # OpusClip signed links die ~24h after export, and a clip may have been approved days ago.
    # Always export fresh links for exactly the clips being scheduled now (Nov 20 failure fix).
    fresh = {}
    ext = [c["ext_id"] for c in clips if c["ext_id"]]
    if ext:
        from . import opus
        fresh = opus.export_urls(ext, name="wd-queue")
        for c in clips:
            if fresh.get(c["ext_id"]):
                con.execute("UPDATE clips SET path=? WHERE id=?", (fresh[c["ext_id"]], c["id"]))
    done = []
    for clip, due in zip(clips, slots):
        copy = json.loads(clip["copy_json"])
        if clip["ext_id"] and not fresh.get(clip["ext_id"]):
            db.log(con, "publish", f"Skipped clip {clip['id']}: could not get a fresh media link", level="warn")
            continue
        clip = dict(clip, path=fresh.get(clip["ext_id"]) or clip["path"])
        url = clip["path"] if clip["path"].startswith("http") else \
            f"{config.PUBLIC_MEDIA_BASE_URL.rstrip('/')}/{Path(clip['path']).name}"
        for plat in platforms:
            if plat not in config.CHANNELS:
                continue
            if plat == "instagram" and "repost_of" in (clip["reasons"] or ""):
                continue   # Instagram showed 0 views on every repost (Dec 25-27); skip reposts there
            try:
                post = buffer.create_post(plat, copy[plat], url, due_at=due,
                                          draft=(config.PUBLISH_MODE != "auto"))
                con.execute("INSERT INTO posts(clip_id,platform,buffer_post_id,status,due_at,created_at)"
                            " VALUES(?,?,?,?,?,?)", (clip["id"], plat, post["id"], post["status"], due, db.now()))
                done.append(post["id"])
            except Exception as e:
                con.execute("INSERT INTO posts(clip_id,platform,status,due_at,error,created_at) VALUES(?,?,?,?,?,?)",
                            (clip["id"], plat, "failed", due, str(e)[:500], db.now()))
                db.log(con, "publish", f"Buffer post failed for clip {clip['id']} on {plat}: {e}", level="error")
        if clip["ext_id"] and config.PUBLISH_MODE == "auto" and "youtube" not in config.CHANNELS:   # old OpusClip route
            try:
                from . import opus
                sid = opus.schedule_youtube(clip["ext_id"], copy["youtube"], due)
                con.execute("INSERT INTO posts(clip_id,platform,buffer_post_id,status,due_at,created_at)"
                            " VALUES(?,?,?,?,?,?)", (clip["id"], "youtube", f"opus:{sid}", "scheduled", due, db.now()))
                done.append(sid)
            except Exception as e:
                con.execute("INSERT INTO posts(clip_id,platform,status,due_at,error,created_at) VALUES(?,?,?,?,?,?)",
                            (clip["id"], "youtube", "failed", due, str(e)[:500], db.now()))
                db.log(con, "publish", f"YouTube (OpusClip) post failed for clip {clip['id']}: {e}", level="error")
        con.execute("UPDATE clips SET status='scheduled' WHERE id=?", (clip["id"],))
    con.commit()
    db.log(con, "publish", f"Queued {len(done)} post(s) in mode={config.PUBLISH_MODE}")
    return done


def collect_metrics(con):
    try:
        nodes = buffer.sent_posts_with_metrics()
    except Exception as e:
        db.log(con, "metrics", f"Metrics pull failed: {e}", level="error")
        return 0
    n = 0
    for node in nodes:
        row = con.execute("SELECT id, sent_at FROM posts WHERE buffer_post_id=?", (node["id"],)).fetchone()
        if not row:
            continue
        m = {x["type"]: x["value"] for x in node.get("metrics") or []}
        sent = node.get("sentAt")
        con.execute("UPDATE posts SET status='sent', sent_at=?, external_link=? WHERE id=?",
                    (sent, node.get("externalLink"), row["id"]))
        hours = None
        if sent:
            hours = (datetime.now(ZoneInfo("UTC")) - datetime.fromisoformat(sent.replace("Z", "+00:00"))).total_seconds() / 3600
        con.execute("INSERT INTO metrics(post_id,read_at,hours_after,views,reach,likes,comments,shares,saves,follows,"
                    "avg_watch_sec,raw) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (row["id"], db.now(), hours, m.get("views", m.get("impressions")), m.get("reach"),
                     m.get("likes", m.get("reactions")), m.get("comments"),
                     m.get("shares", m.get("reposts")), m.get("saves"), m.get("follows"), m.get("averageTimeWatched"), json.dumps(m)))
        n += 1
    con.commit()
    db.log(con, "metrics", f"Pulled metrics for {n} post(s)")
    return n


def release_slot(con, clip_id):
    """Pull a clip's future posts off every platform and put the clip back in the approved queue."""
    import requests
    from . import opus
    for r in con.execute("SELECT id, buffer_post_id FROM posts WHERE clip_id=? AND status='scheduled'", (clip_id,)).fetchall():
        pid = r["buffer_post_id"] or ""
        try:
            if pid.startswith("opus:"):
                requests.delete(f"{opus.API}/publish-schedules/{pid[5:]}", headers=opus.HDR, timeout=60)
            elif pid:
                buffer.gql("mutation($i:DeletePostInput!){deletePost(input:$i){__typename}}", {"i": {"id": pid}})
        except Exception as e:
            db.log(con, "publish", f"Could not remove post {pid} for clip {clip_id}: {e}", level="warn")
        con.execute("UPDATE posts SET status='removed' WHERE id=?", (r["id"],))
    sent = con.execute("SELECT 1 FROM posts WHERE clip_id=? AND status='sent'", (clip_id,)).fetchone()
    con.execute("UPDATE clips SET status=? WHERE id=?", ("published" if sent else "approved", clip_id))   # never re-post a sent clip
    con.commit()


def promote_gta6(con, within_hours=20):
    """Give upcoming slots held by non-GTA-6 clips to approved GTA 6 clips, then re-queue."""
    waiting = con.execute("SELECT COUNT(*) FROM clips WHERE status='approved' AND category IN ('streamer','gta6') "
                          "AND path LIKE 'http%'").fetchone()[0]
    free_now = len(next_slots(con, 6))   # slots already free get filled by queue() anyway
    cutoff = (datetime.now(ZoneInfo("UTC")) + timedelta(hours=within_hours)).strftime("%Y-%m-%dT%H:%M")
    soon = (datetime.now(ZoneInfo("UTC")) + timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M")
    held = con.execute("""SELECT k.id, MIN(p.due_at) due FROM posts p JOIN clips k ON k.id=p.clip_id
                          WHERE p.status='scheduled' AND k.category NOT IN ('streamer','gta6') GROUP BY k.id
                          HAVING due > ? AND due <= ? ORDER BY due""", (soon, cutoff)).fetchall()
    moved = []
    for h in held[:max(0, waiting)]:
        release_slot(con, h["id"])
        moved.append(h["id"])
    db.log(con, "publish", f"GTA 6 first: released slots from clips {moved} for {waiting} waiting GTA 6 clip(s)")
    return queue(con, within_hours=within_hours)


def backfill_youtube(con):
    """After YouTube is connected in Buffer: add a Shorts post to every future post that doesn't have one yet."""
    if not _youtube_channel():
        return []
    rows = con.execute("""SELECT k.*, MIN(p.due_at) due FROM clips k JOIN posts p ON p.clip_id=k.id
                          WHERE p.status='scheduled' AND p.due_at > strftime('%Y-%m-%dT%H:%M','now') AND k.path LIKE '%night-stories-media%'
                          AND NOT EXISTS(SELECT 1 FROM posts y WHERE y.clip_id=k.id AND y.platform='youtube' AND y.status!='failed')
                          GROUP BY k.id""").fetchall()
    done = []
    for k in rows:
        try:
            post = buffer.create_post("youtube", json.loads(k["copy_json"])["youtube"], k["path"], due_at=k["due"], draft=False)
            con.execute("INSERT INTO posts(clip_id,platform,buffer_post_id,status,due_at,created_at) VALUES(?,?,?,?,?,?)",
                        (k["id"], "youtube", post["id"], post["status"], k["due"], db.now()))
            done.append(k["id"])
        except Exception as e:
            db.log(con, "publish", f"YouTube backfill failed for clip {k['id']}: {e}", level="error")
    con.commit()
    db.log(con, "publish", f"YouTube backfill: added Shorts for clips {done}")
    return done
