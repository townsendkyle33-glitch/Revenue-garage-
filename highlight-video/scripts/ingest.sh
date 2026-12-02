#!/usr/bin/env bash
# Normalize every clip in raw/ to one format so they cut together cleanly.
# Usage: scripts/ingest.sh [vertical|horizontal]   (default: vertical 1080x1920)
set -euo pipefail
cd "$(dirname "$0")/.."
MODE="${1:-vertical}"
if [ "$MODE" = vertical ]; then W=1080; H=1920; else W=1920; H=1080; fi
OUTDIR="work/$MODE"; mkdir -p "$OUTDIR"
shopt -s nullglob nocaseglob
for f in raw/*.{mp4,mov,m4v,avi,mkv,hevc,3gp}; do
  base="$(basename "${f%.*}")"; out="$OUTDIR/${base}.mp4"
  [ -f "$out" ] && { echo "skip $base"; continue; }
  echo "ingest $base"
  has_audio=$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$f" | head -1)
  # Fill the frame: blurred copy behind, sharp clip fit on top (handles mixed portrait/landscape)
  vf="[0:v]split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=30:5,eq=brightness=-0.08[bg];[b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,fps=30,format=yuv420p[v]"
  if [ -n "$has_audio" ]; then
    ffmpeg -hide_banner -loglevel error -y -i "$f" -filter_complex "$vf" -map "[v]" -map 0:a:0 \
      -c:v libx264 -preset veryfast -crf 18 -c:a aac -ar 48000 -ac 2 -b:a 192k "$out"
  else
    ffmpeg -hide_banner -loglevel error -y -i "$f" -f lavfi -i anullsrc=r=48000:cl=stereo -filter_complex "$vf" \
      -map "[v]" -map 1:a -shortest -c:v libx264 -preset veryfast -crf 18 -c:a aac -b:a 192k "$out"
  fi
done
echo done
