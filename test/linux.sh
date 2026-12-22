#!/bin/bash
# Runs the app tests on Linux with three virtual monitors. Needs xvfb, xrandr and python3-xlib.
cd "$(dirname "$0")/.." || exit 1
export DISPLAY=:97
Xvfb :97 -noreset -screen 0 5760x1080x24 >/dev/null 2>&1 & X=$!
trap 'kill $P $X 2>/dev/null' EXIT
sleep 2
xrandr --setmonitor M1 1920/500x1080/300+0+0 screen >/dev/null
xrandr --setmonitor M2 1920/500x1080/300+1920+0 none
xrandr --setmonitor M3 1920/500x1080/300+3840+0 none
python3 test/paint.py & P=$!
result=0
for t in ${TESTS:-displays cast second-display files update-popup phone}; do echo "== $t"; timeout 900 node "test/$t.js" || result=1; done
exit $result
