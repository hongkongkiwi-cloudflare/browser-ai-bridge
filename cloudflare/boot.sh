#!/bin/bash
set -eu
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99
# A snapshot can retain symlinks pointing at a previous Chromium process.
export CHROME_USER_DATA_DIR="$HOME/.browser-ai-bridge/chrome-profile"
rm -f "$CHROME_USER_DATA_DIR"/Singleton{Lock,Cookie,Socket}
Xvfb :99 -screen 0 1440x900x24 -nolisten tcp &
for i in {1..100}; do [ -S /tmp/.X11-unix/X99 ] && break; sleep .1; done
x11vnc -display :99 -localhost -forever -nopw -rfbport 5900 -noshm &
websockify --web=/usr/share/novnc 6080 127.0.0.1:5900 &
node src/index.js &
node service.mjs &
wait -n
exit 1
