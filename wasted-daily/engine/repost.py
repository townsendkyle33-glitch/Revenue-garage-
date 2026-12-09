"""Never-empty backup (owner, Dec 1: "always load the next best"): when fresh clips can't fill the queue,
re-queue our best-performing house-format clips that first posted >= 10 days ago (each at most once).
Usage: python3 -m engine.repost [--target 12]"""
import argparse
import json
import sqlite3

from . import db, pipeline


def run(con, target=12, min_age_days=10):
    con.row_factory = sqlite3.Row
    fut = con.execute("SELECT COUNT(*) FROM posts WHERE status='scheduled' AND platform='x' "
                      "AND due_at>=strftime('%Y-%m-%dT%H:%M','now')").fetchone()[0]
    need = max(0, target - fut)
    if not need:
        return []
    done = {r[0] for r in con.execute("SELECT reasons FROM clips WHERE reasons LIKE '%repost_of:%'")}
    done = {int(x.split(":")[1]) for r in done for x in json.loads(r) if x.startswith("repost_of:")}
    rows = con.execute("""SELECT k.id, MAX(m.views) v FROM clips k JOIN posts p ON p.clip_id=k.id JOIN metrics m ON m.post_id=p.id
        WHERE k.path LIKE '%night-stories-media%' AND p.sent_at <= datetime('now', ?) AND k.reasons NOT LIKE '%repost%'
        GROUP BY k.id ORDER BY v DESC""", (f"-{min_age_days} days",)).fetchall()
    made = []
    for r in rows:
        if r["id"] in done or len(made) >= need:
            continue
        k = con.execute("SELECT * FROM clips WHERE id=?", (r["id"],)).fetchone()
        reasons = json.loads(k["reasons"] or "[]") + [f"repost_of:{k['id']}"]
        cur = con.execute("INSERT INTO clips(source_id,start,end,score,reasons,category,transcript,hook,path,copy_json,status,created_at)"
                          " VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (k["source_id"], k["start"], k["end"], 0, json.dumps(reasons),
                          k["category"], k["transcript"], k["hook"], k["path"], k["copy_json"], "approved", db.now()))
        made.append(cur.lastrowid)
    con.commit()
    if made:
        pipeline.queue(con)
        db.log(con, "repost", f"Queued {len(made)} repost(s) of past winners to keep the queue full")
    return made


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--target", type=int, default=12)
    print(run(db.connect(), ap.parse_args().target))
