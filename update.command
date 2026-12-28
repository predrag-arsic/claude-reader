#!/bin/sh
# Double-click on a Mac to get the newest version. The extension loads it when you next open the player.
cd "$(dirname "$0")" || exit 1
if git pull --ff-only; then
  echo
  echo "You have version $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' extension/manifest.json)."
  echo "Open the reader in a Claude chat and it switches to it by itself."
else
  echo
  echo "The update did not work. Copy the text above and send it to Claude."
fi
