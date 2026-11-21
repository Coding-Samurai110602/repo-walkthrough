"""Writing "Walkthrough data v2": the index at the given path, plus one part per module next to it,
named `<stem>.part-NNN.json` (NNN three digits, four past 999), where <stem> is the index file's
name without `.json`. The index and each part are validated against schema.py before anything is
written, so a file on disk always matches the contract.
"""
import json
import os
import re
from pathlib import Path

from .schema import WalkthroughIndex, WalkthroughPart


def _write(path: Path, text: str) -> None:
    """Write through a new temp file in the same folder, then os.replace it into place, so an existing
    symlink at `path` is never followed. A symlink at `path` is refused outright."""
    if path.is_symlink():
        raise ValueError(f"refusing to write {path.name}: it is a symbolic link")
    tmp = path.parent / f".{path.name}.{os.getpid()}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o644)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def part_name(stem: str, i: int) -> str:
    return f"{stem}.part-{i:03d}.json"


def write_walkthrough(result: dict, out: str | os.PathLike) -> list[Path]:
    """Write result = {"index": ..., "parts": [...]} (pipeline.run's first return value) to `out`
    and its parts. Returns the paths written, index first. Old parts of the same stem that the new
    index does not list are removed, so a viewer never finds a stale part beside a fresh index."""
    out = Path(out)
    stem = out.name[:-5] if out.name.endswith(".json") else out.name
    index = json.loads(json.dumps(result["index"]))
    parts = result["parts"]
    if len(parts) != len(index["parts"]):
        raise ValueError("the index lists a different number of parts than were given")
    names = {}
    for i, entry in enumerate(index["parts"], 1):
        names[entry["file"]] = part_name(stem, i)
        entry["file"] = part_name(stem, i)
    for m in index["modules"]:
        m["part"] = names.get(m["part"], m["part"])
    validated_parts = []
    for entry, part in zip(index["parts"], parts):
        if part["module"] != entry["module"]:
            raise ValueError(f"part for {part['module']} is listed as {entry['module']}")
        validated_parts.append(WalkthroughPart.model_validate(part).model_dump(by_alias=True))
    index = WalkthroughIndex.model_validate(index).model_dump(by_alias=True)
    out.parent.mkdir(parents=True, exist_ok=True)
    for target in [out] + [out.parent / e["file"] for e in index["parts"]]:
        if target.is_symlink():                       # refuse before writing anything
            raise ValueError(f"refusing to write {target.name}: it is a symbolic link")
    written = []
    for entry, part in zip(index["parts"], validated_parts):
        path = out.parent / entry["file"]
        _write(path, json.dumps(part, indent=1))
        written.append(path)
    keep = {e["file"] for e in index["parts"]}
    pattern = re.compile(rf"^{re.escape(stem)}\.part-\d{{3,4}}\.json$")
    for old in out.parent.iterdir():
        if pattern.match(old.name) and old.name not in keep and old.is_file() and not old.is_symlink():
            old.unlink()
    _write(out, json.dumps(index, indent=1))
    return [out] + written
