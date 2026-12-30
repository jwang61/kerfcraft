#!/usr/bin/env python3
"""
update_projects_index.py — Scans root *.kerfcraft.json files and generates
projects/index.json so the hosted KerfCraft PWA can sync projects in one click.
"""

import glob
import json
import os
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "projects")
OUT_FILE = os.path.join(OUT_DIR, "index.json")


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    entries = []
    pattern = os.path.join(ROOT, "*.kerfcraft.json")
    for filepath in sorted(glob.glob(pattern)):
        rel_name = os.path.basename(filepath)
        try:
            with open(filepath, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception as exc:
            print(f"Skipping {rel_name}: {exc}")
            continue

        proj = data.get("project", data)
        if not isinstance(proj, dict) or not isinstance(proj.get("parts"), list):
            print(f"Skipping {rel_name}: unrecognized schema")
            continue

        bp = proj.get("buildPlan") if isinstance(proj.get("buildPlan"), dict) else None
        steps = bp.get("steps", []) if bp else []
        hardware = bp.get("hardware", []) if bp else []
        updated_at = proj.get("updatedAt") or data.get("exportedAt") or ""

        entries.append({
            "file": rel_name,
            "path": f"./{rel_name}",
            "sourceId": str(proj.get("id") or rel_name),
            "name": str(proj.get("name") or rel_name),
            "notes": str(proj.get("notes") or "")[:180],
            "updatedAt": str(updated_at),
            "partsCount": len(proj.get("parts", [])),
            "stocksCount": len(proj.get("stocks", [])),
            "hasBuildPlan": bool(steps),
            "stepCount": len(steps),
            "hardwareCount": len(hardware),
        })

    entries.sort(key=lambda e: e.get("updatedAt", ""), reverse=True)
    manifest = {
        "format": "kerfcraft-index",
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "projects": entries,
    }
    with open(OUT_FILE, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")

    print(f"Wrote {OUT_FILE} with {len(entries)} project(s).")


if __name__ == "__main__":
    main()
