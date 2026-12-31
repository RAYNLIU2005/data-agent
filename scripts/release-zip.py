"""Assemble redistributable suite artifacts; never package a local HOME or node_modules."""
import argparse
import hashlib
import json
import pathlib
import shutil
import stat
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
VERSION = json.loads((ROOT / 'package.json').read_text())['version']
SOURCE = ('AGENTS.md', 'agent.md', 'README.md', 'CHANGELOG.md', 'package.json', 'package-lock.json',
          '.gitignore', '.gitlab-ci.yml', 'adapters', 'config', 'deployment', 'docs', 'domains',
          'packages', 'plugins', 'profiles', 'scripts', 'skills', 'tests')
INSTALL = ('README.md', 'CHANGELOG.md', 'package.json', 'package-lock.json', 'config', 'deployment',
           'docs', 'profiles', 'scripts/files.mjs', 'scripts/release.mjs', 'adapters/dsh/bindings.js',
           'adapters/dsh/environment.js', 'packages/presentation/python.js', 'dist')
SKIP = {'.git', '.DS_Store', 'node_modules', '__pycache__', '.env', '.npmrc'}


def members(base, names):
    result = {}
    for name in names:
        target = base / name
        for p in ([target] if target.is_file() else target.rglob('*')):
            rel = p.relative_to(base)
            if any(x in SKIP or x.startswith(('.env.', '._')) for x in rel.parts):
                continue
            if p.is_symlink():
                raise ValueError(f'No symlinks in release: {rel}')
            if p.is_file():
                if p.suffix in {'.sqlite', '.pem', '.key', '.log'}:
                    raise ValueError(f'Restricted runtime artifact: {rel}')
                result[rel.as_posix()] = p
    return result


def archive(out, tag, entries):
    name = f'Data-Agent-{VERSION}-{tag}'
    target = out / f'{name}.zip'
    pending = target.with_suffix('.zip.part')
    with zipfile.ZipFile(pending, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for rel, p in sorted(entries.items()):
            info = zipfile.ZipInfo(f'{name}/{rel}', (2000, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with p.open('rb') as src, z.open(info, 'w') as dest:
                shutil.copyfileobj(src, dest)
    with zipfile.ZipFile(pending) as z:
        if (failure := z.testzip()):
            raise ValueError(f'Corrupt archive: {failure}')
    pending.replace(target)
    return target


def sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', type=pathlib.Path, default=ROOT.parent / 'release')
    ap.add_argument('--offline-seed', type=pathlib.Path)
    ap.add_argument('--python-wheels', type=pathlib.Path)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    plugin_entries = members(ROOT, INSTALL)
    expected = json.loads((ROOT / 'dist/release.json').read_text())['releaseId']
    index = json.loads((ROOT / 'dist/plugins/index.json').read_text())
    if index['releaseId'] != expected or len(index['archives']) != len(json.loads((ROOT / 'dist/release.json').read_text())['profiles']) + 1:
        raise ValueError('Build and verify all six plugin packages first')
    for item in index['archives'].values():
        if sha(ROOT / 'dist/plugins' / item['file']) != item['sha256']:
            raise ValueError(f'Mismatched plugin archive: {item["file"]}')
    artifacts = [archive(args.out, 'Source', members(ROOT, SOURCE)), archive(args.out, 'Plugins', plugin_entries)]
    if args.offline_seed:
        seed = json.loads((args.offline_seed / 'seed.json').read_text())
        if seed['releaseId'] != expected or seed['platform'] != 'darwin-arm64':
            raise ValueError('Offline seed must match the exact plugin release and ARM64 platform')
        extras = members(args.offline_seed, ('seed.json', 'packages-and-licenses.json', 'content'))
        checks = {k.removeprefix('content/'): sha(p) for k, p in extras.items() if k.startswith('content/')}
        if checks != seed['files']:
            raise ValueError('Offline seed checksums do not match')
        wheel_entries = {}
        if args.python_wheels:
            wheels = members(args.python_wheels, tuple(p.name for p in args.python_wheels.glob('*.whl')) + ('requirements.txt', 'LICENSE-FILES.txt'))
            locked = {line.rsplit('--hash=sha256:', 1)[-1] for line in wheels['requirements.txt'].read_text().splitlines() if line.strip()}
            if {sha(p) for k, p in wheels.items() if k.endswith('.whl')} != locked:
                raise ValueError('Python wheel hashes do not match requirements.txt')
            wheel_entries = {'python-wheels/' + k: p for k, p in wheels.items()}
        artifacts.append(archive(args.out, 'Offline-macOS-arm64', plugin_entries | {'pnpm-seed/' + k: p for k, p in extras.items()} | wheel_entries))
    report = args.out / f'Data-Agent-{VERSION}-ACCEPTANCE.md'
    shutil.copyfile(ROOT / 'docs/ACCEPTANCE.md', report)
    artifacts.append(report)
    hashes = ''.join(f'{sha(p)}  {p.name}\n' for p in artifacts)
    (args.out / 'SHA256SUMS').write_text(hashes)
    print(hashes, end='')


if __name__ == '__main__':
    main()
