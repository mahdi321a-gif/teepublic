#!/usr/bin/env bash
# Sync shared files, build single-file dashboard, package all ZIPs.
set -euo pipefail
cd "$(dirname "$0")"
OUT="$HOME/workspace/your_files"
mkdir -p "$OUT" dist

# 1) shared logic -> dashboard + extension (single source of truth, no drift)
cp shared/config.js shared/lib.js shared/db.js dashboard/js/
cp shared/config.js shared/lib.js shared/db.js extension/js/
cp README.md dashboard/README.md
cp README.md extension/README.md

# 2) dashboard: ONE self-contained index.html (CSS+JS inlined, deploy-proof)
python3 - <<'PY'
import re, pathlib
root = pathlib.Path('dashboard')
html = (root/'index.html').read_text()
css = (root/'dashboard.css').read_text()
html = html.replace('<link rel="stylesheet" href="dashboard.css">',
                    '<style>\n' + css + '\n</style>')
for src in ['js/config.js','js/lib.js','js/db.js','js/dashboard.js']:
    js = (root/src).read_text().replace('</script>', '<\\/script>')
    html = html.replace(f'<script src="{src}"></script>',
                        '<script>\n' + js + '\n</script>')
assert 'dashboard.css' not in html and 'src="js/' not in html, 'inlining failed'
pathlib.Path('dist/index.html').write_text(html)
print('dashboard single-file:', len(html), 'bytes')
PY
cp README.md dist/README.md
rm -f "$OUT/TeePublic-Automation-Dashboard-Netlify.zip"
(cd dist && zip -qr "$OUT/TeePublic-Automation-Dashboard-Netlify.zip" index.html README.md)

# 3) extension (Chromium): top folder teepublic-automation-extension/
rm -rf dist/ext && mkdir -p dist/ext/teepublic-automation-extension
cp -r extension/* dist/ext/teepublic-automation-extension/
rm -f "$OUT/TeePublic-Automation-Extension.zip"
(cd dist/ext && zip -qr "$OUT/TeePublic-Automation-Extension.zip" teepublic-automation-extension)

# 4) extension (Firefox, experimental): same, manifest swapped
rm -rf dist/ext-ff && mkdir -p dist/ext-ff/teepublic-automation-extension
cp -r extension/* dist/ext-ff/teepublic-automation-extension/
cp extension/manifest.firefox.json dist/ext-ff/teepublic-automation-extension/manifest.json
rm -f "$OUT/TeePublic-Automation-Extension-Firefox.zip"
(cd dist/ext-ff && zip -qr "$OUT/TeePublic-Automation-Extension-Firefox.zip" teepublic-automation-extension)

echo "Built:"
ls -la "$OUT"/TeePublic-Automation*.zip
