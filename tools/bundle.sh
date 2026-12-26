#!/bin/sh
# Joins the modules into one script (used to run the same brain inside a browser tab).
cd "$(dirname "$0")/.." && for f in rules language api engine; do sed -E "/^import /d; s/^export //" src/$f.mjs; done > bundle.js; echo "window.HOTEL={createApi,createEngine,toEnglish,readMessage,roomNeeds,readNotice};" >> bundle.js
