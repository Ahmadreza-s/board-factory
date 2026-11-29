#!/bin/zsh
cd -- "$(dirname -- "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  for candidate in "$HOME"/.nvm/versions/node/*/bin/node(N); do
    if [[ -x "$candidate" ]]; then export PATH="${candidate:h}:$PATH"; break; fi
  done
fi
if ! command -v node >/dev/null 2>&1; then
  print 'Board Factory requires Node.js 22 or newer.'
  read -k 1
  exit 1
fi
if ! node --input-type=module -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)'; then
  print 'Board Factory requires Node.js 22 or newer.'
  read -k 1
  exit 1
fi
export PORT=4173
exec node scripts/launch-local.mjs
