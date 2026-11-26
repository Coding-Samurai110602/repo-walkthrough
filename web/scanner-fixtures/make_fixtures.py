"""Build the JS scanner's test oracle: the Python scanner's repo map for each repo in repos.json.

    python -m web.scanner-fixtures.make_fixtures      # not importable (hyphen); run as below
    python web/scanner-fixtures/make_fixtures.py [name ...]

For each repo it downloads the zip GitHub serves for HEAD (codeload, the same bytes the Studio
gets), reads the commit from the zip comment (git archive stores the commit ID there:
https://git-scm.com/docs/git-archive), checks the central directory against the limits before
extracting, extracts regular files into a fresh temp folder named after the repo, recreates
symlink entries as real symlinks (as a git checkout would, so the oracle is Phase 1's behaviour),
runs walkthrough.scan.scan(), and writes <name>.map.json.gz plus <name>.meta.json here.

Nothing from a repo is run, imported or installed. Zips are cached in .zips/ (gitignored)."""
import gzip
import hashlib
import platform
import subprocess
import json
import os
import re
import shutil
import stat
import sys
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT))
from walkthrough.scan import scan  # noqa: E402

MAX_ZIP_BYTES = 100 * 1024 * 1024       # download cap, as SPEC.md "Repo acquisition"
MAX_FILES = 20_000                      # app/config.py MAX_FILES
MAX_UNCOMPRESSED = 200 * 1024 * 1024    # app/config.py MAX_CHECKOUT_MB
SHA_RE = re.compile(r"[0-9a-f]{40}|[0-9a-f]{64}")


def download(source: str, dest: Path) -> None:
    url = f"https://codeload.github.com/{source}/legacy.zip/HEAD"
    req = urllib.request.Request(url, headers={"User-Agent": "repo-walkthrough-fixtures"})
    tmp = dest.with_suffix(".part")
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as fh:
        total = 0
        while chunk := r.read(1 << 20):
            total += len(chunk)
            if total > MAX_ZIP_BYTES:
                raise SystemExit(f"{source}: zip over {MAX_ZIP_BYTES} bytes")
            fh.write(chunk)
    tmp.replace(dest)


def safe_rel(name: str, top: str) -> str | None:
    """Entry path without the top folder, or None if it must be refused."""
    if "\\" in name or name.startswith("/") or "\x00" in name:
        raise SystemExit(f"refused entry name {name!r}")
    if not name.startswith(top):
        raise SystemExit(f"entry outside the top folder: {name!r}")
    rel = name[len(top):]
    parts = PurePosixPath(rel).parts
    if any(p in ("..", ".") for p in parts):
        raise SystemExit(f"refused entry name {name!r}")
    return rel or None


def build(entry: dict) -> dict:
    name, source = entry["name"], entry["source"]
    zips = HERE / ".zips"
    zips.mkdir(exist_ok=True)
    zpath = zips / f"{name}.zip"
    if not zpath.exists():
        download(source, zpath)
    z = zipfile.ZipFile(zpath)
    commit = z.comment.decode("ascii", "replace").strip()
    if not SHA_RE.fullmatch(commit):
        raise SystemExit(f"{name}: zip comment is not a commit id: {commit!r}")
    infos = z.infolist()
    if len(infos) > MAX_FILES:
        raise SystemExit(f"{name}: {len(infos)} entries, over {MAX_FILES}")
    total = sum(i.file_size for i in infos)
    if total > MAX_UNCOMPRESSED:
        raise SystemExit(f"{name}: {total} bytes uncompressed, over {MAX_UNCOMPRESSED}")
    top = infos[0].filename
    if not (top.endswith("/") and top.count("/") == 1):
        raise SystemExit(f"{name}: no single top folder ({top!r})")
    tmp = Path(tempfile.mkdtemp(prefix="wt-fixture-"))
    root = tmp / name
    root.mkdir()
    links = []
    try:
        for i in infos:
            rel = safe_rel(i.filename, top)
            if rel is None:
                continue
            mode = (i.external_attr >> 16) & 0xFFFF
            dest = root / rel
            if i.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
            elif stat.S_ISLNK(mode):
                links.append((rel, z.read(i).decode("utf-8", "replace")))
            else:
                dest.parent.mkdir(parents=True, exist_ok=True)
                with z.open(i) as src, open(dest, "xb") as out:
                    shutil.copyfileobj(src, out)
        real_root = root.resolve()
        for rel, target in links:        # last, so no extraction ever writes through a link
            dest = root / rel
            parent = dest.parent.resolve()   # an earlier link could make the parent point outside
            if parent != real_root and real_root not in parent.parents:
                raise SystemExit(f"{name}: link {rel!r} would be created outside the repo")
            parent.mkdir(parents=True, exist_ok=True)
            os.symlink(target, parent / dest.name)
        t0 = time.time()
        m = scan(str(root))
        secs = round(time.time() - t0, 2)
    finally:
        shutil.rmtree(tmp)
    data = json.dumps(m, ensure_ascii=False).encode()
    with open(HERE / f"{name}.map.json.gz", "wb") as raw, \
            gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=9, mtime=0, filename="") as fh:
        fh.write(data)     # mtime 0 and no name: the same map gives the same bytes
    meta = {"name": name, "source": source, "ref": "HEAD", "commit": commit,
            "zip_bytes": zpath.stat().st_size,
            "zip_sha256": hashlib.sha256(zpath.read_bytes()).hexdigest(),
            "entries": len(infos), "uncompressed_bytes": total,
            "symlinks": [{"path": r, "target": t} for r, t in links],
            "files": len(m["files"]), "edges": len(m["edges"]),
            "scan_seconds": secs, "map_bytes": len(data),
            # ast output (Python symbols) can change between Python versions; record both.
            "python": platform.python_version(),
            "scanner_commit": subprocess.run(["git", "-C", str(ROOT), "log", "-1", "--format=%H", "--",
                                              "walkthrough/scan.py", "walkthrough/langs"],
                                             capture_output=True, text=True).stdout.strip()}
    (HERE / f"{name}.meta.json").write_text(json.dumps(meta, indent=1) + "\n")
    return meta


if __name__ == "__main__":
    repos = json.loads((HERE / "repos.json").read_text())
    want = set(sys.argv[1:])
    for e in repos:
        if want and e["name"] not in want:
            continue
        m = build(e)
        print(f"{m['name']:24} {m['commit'][:10]} files={m['files']:5} edges={m['edges']:5} "
              f"links={len(m['symlinks'])} scan={m['scan_seconds']}s map={m['map_bytes']//1024}KB")
