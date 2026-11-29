#!/usr/bin/env python3
"""Package committed source and a localhost production build; no installed packages are needed to run it."""
import argparse
import hashlib
import json
import subprocess
import zipfile
from datetime import datetime, timezone
from pathlib import Path

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, required=True, help='Destination ZIP filename')
args = parser.parse_args()

def git(*arguments):
    return subprocess.check_output(['git', *arguments], cwd=root)

if git('status', '--porcelain', '--untracked-files=no'):
    raise SystemExit('Commit tracked source changes before packaging a release.')
version = json.loads((root / 'package.json').read_text())['version']
folder = 'Board-Factory-' + version
index = root / 'out/index.html'
if not index.is_file() or not (root / 'runtime/api.mjs').is_file():
    raise SystemExit('Run npm run build before packaging.')
if '/board-factory/_next/' in index.read_text():
    raise SystemExit('Build for localhost with NEXT_PUBLIC_BASE_PATH= npm run build; the Pages build cannot run locally.')

names = {name for name in git('ls-files', '-z').decode().split('\0') if name}
names.update(path.relative_to(root).as_posix() for path in (root / 'out').rglob('*') if path.is_file())
checksums = {}
args.output = args.output.resolve()
args.output.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(args.output, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for name in sorted(names):
        path = root / name
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):
            raise SystemExit('Unsupported release file: ' + name)
        checksums[name] = hashlib.sha256(path.read_bytes()).hexdigest()
        archive.write(path, folder + '/' + name)
    manifest = {
        'format': 'board-factory-release', 'name': 'Board Factory', 'version': version,
        'commit': git('rev-parse', 'HEAD').decode().strip(),
        'builtAt': datetime.now(timezone.utc).isoformat(),
        'requires': 'Node.js 22 or newer', 'start': 'npm start',
        'url': 'http://127.0.0.1:4173/', 'files': checksums,
    }
    archive.writestr(folder + '/RELEASE.json', json.dumps(manifest, indent=2) + '\n')
with zipfile.ZipFile(args.output) as archive:
    if archive.testzip() is not None:
        raise SystemExit('Release ZIP integrity check failed.')
print(f'Created {args.output} ({args.output.stat().st_size:,} bytes, {len(checksums)} files)')
