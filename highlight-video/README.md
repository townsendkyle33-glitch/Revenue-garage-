# Football highlight video — workflow
1. Drop clips in `raw/` (no conversion step; segments are stabilized and framed straight from the originals at render time).
2. `python3 scripts/analyze.py` → quick scan (~5s/clip, re-run after each batch): crowd-noise spikes, date, contact sheets in `analysis/`.
3. Write `edl.json` (the cut list: clip, in/out, slow-mo speed, zoom, caption, title and end cards, music, voiceover).
4. `python3 scripts/build.py [--format vertical|horizontal] [--output name.mp4]` → `output/highlight.mp4`, with game sound and music ducked under the voiceover, and loudness set to -14 LUFS for social.
Media folders are git-ignored.
