#!/bin/sh
# Rigenera docs/ (versione di prova per GitHub Pages) da public/ e demo/.
set -eu
cd "$(dirname "$0")/.."
rm -rf docs
mkdir docs
cp -r public/. docs/
rm -rf docs/.well-known docs/*.apk
cp demo/demo.js docs/
sed -i 's#<script src="app.js"></script>#<script src="demo.js"></script>\n  <script src="app.js"></script>#' docs/index.html
grep -q 'demo.js' docs/index.html || { echo 'demo.js non inserito in docs/index.html' >&2; exit 1; }
touch docs/.nojekyll
