#!/bin/sh
# Lists numeric literals in product code, tests and analysis scripts, one per line as file:line: number  context.
# Skips 0, 1, 2, vendored/minified files and snapshots. Diff the output of two commits to see every new number in a PR:
#   git stash -u; qa/tools/find-constants.sh > /tmp/a; git stash pop; qa/tools/find-constants.sh > /tmp/b; diff /tmp/a /tmp/b
cd "$(dirname "$0")/../.." || exit 1
files=$(git ls-files 'webcodecs/site/*.js' 'webcodecs/site/*.html' 'webcodecs/site/baseline/*' 'webcodecs/tests/*.mjs' 'webcodecs/tests/*.py' 'webcodecs/tests/*.html' 'real-video/*.js' 'real-video/*.html' 'real-video/*.py' '*.html' '*.mjs' | grep -v -e mp4box.min.js -e '^snapshots/' | grep -E '\.(js|mjs|html|py)$')
for f in $files; do
  # strip CSS blocks from html so colors and sizes do not drown the list
  awk -v F="$f" '
    /<style/ {css=1} /<\/style>/ {css=0; next} css {next}
    { line=$0;
      while (match(line, /(^|[^A-Za-z0-9_#.])([0-9]*\.[0-9]+|[0-9]+)(e-?[0-9]+)?/)) {
        tok=substr(line, RSTART, RLENGTH); sub(/^[^0-9.]/, "", tok);
        ctx=substr(line, (RSTART>30?RSTART-30:1), 70);
        if (tok!="0" && tok!="1" && tok!="2" && tok!="0.0" && tok!="1.0") printf "%s:%d: %s\t%s\n", F, NR, tok, ctx;
        line=substr(line, RSTART+RLENGTH);
      } }' "$f"
done
