"""Prepare a previously built tools/web-dist.sh release for the WebOS viewer."""
from hashlib import sha256
from pathlib import Path
import gzip
import json
import re
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
site = root / 'dist'
dest = Path(sys.argv[1]).resolve()
if dest.is_relative_to(root) or dest.exists():
    raise SystemExit('Use a new output directory outside the repository.')
if subprocess.check_output(['git','-C',root,'status','--porcelain','--untracked-files=no']):
    raise SystemExit('Build the selected clean source commit first.')
if not list(site.glob('paintrs-*_bg.wasm.gz')):
    raise SystemExit('Run tools/web-dist.sh first.')
shutil.copytree(site, dest, ignore=shutil.ignore_patterns('_headers', '.cargo_vcs_info.json'))
html = dest / 'index.html'
source = html.read_text()
def external(match):
    attributes, code = match.groups()
    if re.search(r'\bsrc\s*=',attributes):
        return match.group()
    is_module = 'type="module"' in attributes
    name = 'boot-' + sha256(code.encode()).hexdigest()[:16] + ('.mjs' if is_module else '.js')
    (dest/name).write_text(code)
    return f'<script{attributes} src="./{name}"></script>'
html.write_text(re.sub(r'<script([^>]*)>(.*?)</script>',external,source,flags=re.DOTALL|re.I))
if (dest/'index.html.gz').exists():
    (dest/'index.html.gz').write_bytes(gzip.compress(html.read_bytes(),mtime=0))
files=[]
for entry in sorted(dest.rglob('*')):
    if entry.is_file():
        if not all(re.fullmatch(r'[A-Za-z0-9_@+-][A-Za-z0-9_@+.\-]*', part)
                   for part in entry.relative_to(dest).parts):
            raise SystemExit(f'Unsupported public asset path: {entry.relative_to(dest)}')
        files.append({'path':entry.relative_to(dest).as_posix(),'bytes':entry.stat().st_size,
                      'sha256':sha256(entry.read_bytes()).hexdigest()})
def git(ref):
    return subprocess.check_output(['git','-C',root,'rev-parse',ref],text=True).strip()
receipt={'schema':'webos-component-build/1','component':'paint-rs','sourceCommit':git('HEAD'),
         'sourceTree':git('HEAD^{tree}'),'cargoLockSHA256':sha256((root/'Cargo.lock').read_bytes()).hexdigest(),
         'files':files}
(dest/'component-build.json').write_text(json.dumps(receipt,indent=2)+'\n')
