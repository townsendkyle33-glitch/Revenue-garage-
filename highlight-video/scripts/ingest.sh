#!/usr/bin/env bash
# Normalize every clip in raw/ to one format so they cut together cleanly.
# Usage: scripts/ingest.sh [vertical|horizontal]   (default: vertical 1080x1920)
# - Clips close to the target shape (e.g. Meta glasses 3:4 into 9:16) are crop-filled.
# - Clips far off (sideways into vertical) get a blurred background fill.
# - Every clip gets 2-pass vid.stab stabilization (smooths head-motion on POV footage).
set -euo pipefail
cd "$(dirname "$0")/.."
MODE="${1:-vertical}"
if [ "$MODE" = vertical ]; then W=1080; H=1920; else W=1920; H=1080; fi
OUTDIR="work/$MODE"; mkdir -p "$OUTDIR" work/stab
shopt -s nullglob nocaseglob
for f in raw/*.{mp4,mov,m4v,avi,mkv,hevc,3gp}; do
  base="$(basename "${f%.*}")"; out="$OUTDIR/${base}.mp4"
  [ -f "$out" ] && { echo "skip $base"; continue; }
  echo "ingest $base"
  read -r sw sh rot < <(ffprobe -v error -select_streams v:0 -show_entries stream=width,height:stream_side_data=rotation \
      -of default=nw=1:nk=1 "$f" | tr '\n' ' '; echo)
  rot="${rot:-0}"; rot="${rot#-}"
  if [ "$rot" = 90 ] || [ "$rot" = 270 ]; then t=$sw; sw=$sh; sh=$t; fi
  # fraction of the source kept if we crop-fill: min(src_ar,tgt_ar)/max(src_ar,tgt_ar)
  keep=$(python3 -c "s=$sw/$sh; t=$W/$H; print(min(s,t)/max(s,t))")
  # stabilization pass 1 (shared across formats)
  trf="work/stab/${base}.trf"
  [ -f "$trf" ] || ffmpeg -hide_banner -loglevel error -y -i "$f" -vf "vidstabdetect=shakiness=6:accuracy=12:result=$trf" -f null -
  stab="vidstabtransform=input=$trf:smoothing=20:zoom=4:optzoom=0,unsharp=5:5:0.6"
  if python3 -c "import sys; sys.exit(0 if $keep >= 0.70 else 1)"; then
    vf="[0:v]$stab,scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,format=yuv420p[v]"
  else
    vf="[0:v]$stab,split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=30:5,eq=brightness=-0.08[bg];[b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,fps=30,format=yuv420p[v]"
  fi
  has_audio=$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$f" | head -1)
  if [ -n "$has_audio" ]; then
    ffmpeg -hide_banner -loglevel error -y -i "$f" -filter_complex "$vf" -map "[v]" -map 0:a:0 \
      -c:v libx264 -preset veryfast -crf 18 -c:a aac -ar 48000 -ac 2 -b:a 192k "$out"
  else
    ffmpeg -hide_banner -loglevel error -y -i "$f" -f lavfi -i anullsrc=r=48000:cl=stereo -filter_complex "$vf" \
      -map "[v]" -map 1:a -shortest -c:v libx264 -preset veryfast -crf 18 -c:a aac -b:a 192k "$out"
  fi
done
echo done
