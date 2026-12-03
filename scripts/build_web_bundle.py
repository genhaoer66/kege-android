"""Package verified WebBundle assets and bundle.json for direct-mode online updates."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
DIRECT_NATIVE = (
    "crypto.js", "parse_timetable.js", "session.js", "bridge.js",
    "direct_session.js", "direct_app.js", "direct_api.js",
    "parse_html_table.js", "parse_exams.js", "parse_grades.js", "parse_profile.js", "api.js",
)


def _write_text(path, text):
    with Path(path).open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def assemble_direct_assets(target_dir):
    """Assemble the exact 20 direct-mode assets with identical byte output as APK builds."""
    target = Path(target_dir)
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)

    _write_text(target / "index.html", (ROOT / "web/native/direct_login.html").read_text(encoding="utf-8-sig"))
    shutil.copyfile(ROOT / "web/native/direct.css", target / "direct.css")

    for name in ("style.css", "app.js", "data/exams.js", "data/grades.js", "data/timetable.js", "data/periods.js", "data/calendar_export.js"):
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        if name == "data/periods.js":
            periods = json.loads((ROOT / "web/data/periods.json").read_text(encoding="utf-8-sig"))
            script = (ROOT / "web/data/periods.js").read_text(encoding="utf-8-sig")
            _write_text(dest, "globalThis.KegeBundledPeriods = " + json.dumps(periods) + ";\n" + script)
        else:
            shutil.copyfile(ROOT / "web" / name, dest)

    for name in DIRECT_NATIVE:
        dest = target / "native" / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / "web/native" / name, dest)

    return sorted(p.relative_to(target).as_posix() for p in target.rglob("*") if p.is_file())


def build_bundle(out_dir, rev, min_app_code, base_url, notes):
    """Generate versioned WebBundle files directory and bundle.json manifest."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    subdir_name = f"bundle-r{rev}"
    asset_dir = out / subdir_name
    rel_paths = assemble_direct_assets(asset_dir)
    clean_base = base_url.rstrip("/")

    files = {}
    for rel in rel_paths:
        raw = (asset_dir / rel).read_bytes()
        files[rel] = {
            "url": f"{clean_base}/{subdir_name}/{rel}",
            "sha256": hashlib.sha256(raw).hexdigest(),
            "bytes": len(raw),
        }

    manifest = {
        "rev": int(rev),
        "minAppCode": int(min_app_code),
        "notes": notes,
        "files": files,
    }
    manifest_path = out / "bundle.json"
    _write_text(manifest_path, json.dumps(manifest, ensure_ascii=False, separators=(",", ":")))
    return manifest_path, asset_dir


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True)
    parser.add_argument("--rev", type=int, required=True)
    parser.add_argument("--min-app-code", type=int, default=4)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--notes", default="")
    args = parser.parse_args()
    manifest_file, bundle_assets = build_bundle(args.out, args.rev, args.min_app_code, args.base_url, args.notes)
    print(f"Built WebBundle rev {args.rev}: {manifest_file} ({bundle_assets})")
