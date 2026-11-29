#!/usr/bin/env bash
# Turn a screen recording into a small, sharp README GIF.
# Usage: [CROP=w:h:x:y] scripts/make-gif.sh INPUT.mov OUTPUT.gif [WIDTH=900] [FPS=15] [START=0] [DURATION]
# CROP is in source pixels (ffmpeg crop syntax), applied before scaling.
# Needs ffmpeg (brew install ffmpeg). Two-pass palette for clean colours and small files.
set -euo pipefail
in=$1; out=$2; width=${3:-900}; fps=${4:-15}; start=${5:-0}; dur=${6:-}
trim=(-ss "$start"); [ -n "$dur" ] && trim+=(-t "$dur")
filters="fps=$fps,${CROP:+crop=$CROP,}scale=$width:-1:flags=lanczos"
palette=$(mktemp -t palette).png
ffmpeg -v error -y "${trim[@]}" -i "$in" -vf "$filters,palettegen=stats_mode=diff" "$palette"
ffmpeg -v error -y "${trim[@]}" -i "$in" -i "$palette" \
  -lavfi "$filters [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" "$out"
rm -f "$palette"
ls -lh "$out" | awk '{print $5, $9}'
