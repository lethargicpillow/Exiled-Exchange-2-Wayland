#!/usr/bin/env python3
"""Check fork release metadata, including the Wayland prerelease suffix."""
import json
import re
from pathlib import Path

version = json.loads(Path("main/package.json").read_text())["version"]
lock = json.loads(Path("main/package-lock.json").read_text())
assert re.fullmatch(r"\d+\.\d+\.\d+-wayland(?:\.\d+)?", version), version
assert lock["version"] == lock["packages"][""]["version"] == version
assert f"Exiled-Exchange-2-{version}-x86_64.AppImage" in Path("README.md").read_text()
assert re.search(r"appVersion:\s*['\"]" + re.escape(version) + r"['\"]", Path("docs/.vitepress/config.js").read_text())
assert f"placeholder: {version}" in Path(".github/ISSUE_TEMPLATE/bug-report.yml").read_text()
print("Version check passed:", version)
