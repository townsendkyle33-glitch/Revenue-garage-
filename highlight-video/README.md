# Football highlight video — workflow
1. Drop clips in `raw/` → `scripts/ingest.sh vertical` (or `horizontal`) normalizes everything to one size and frame rate, with a blurred fill behind sideways or vertical shots.
2. `python3 scripts/analyze.py` → finds crowd-noise spikes (big plays) and builds frame contact sheets in `analysis/`.
3. Write `edl.json` (the cut list: clip, in/out, slow-mo speed, zoom, caption, title and end cards, music, voiceover).
4. `python3 scripts/build.py` → `output/highlight.mp4`, with game sound and music ducked under the voiceover, and loudness set to -14 LUFS for social.
Media folders are git-ignored.
