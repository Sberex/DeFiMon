"""Build the Claude plugin upload archive (Claude Desktop, Cowork, claude.ai)."""
from pathlib import Path
import json
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
plugin = root / "claude-plugin"
manifest = json.loads((plugin / ".claude-plugin/plugin.json").read_text())
servers = json.loads((plugin / ".mcp.json").read_text())["mcpServers"]
assert servers == {"defimon": {"type": "http", "url": "https://mcp.sberex.com/mcp"}}
marketplace = json.loads((root / ".claude-plugin/marketplace.json").read_text())
assert [p["source"] for p in marketplace["plugins"]] == ["./claude-plugin"]
skills = sorted(p.relative_to(plugin).as_posix() for p in plugin.glob("skills/*/SKILL.md"))
assert "skills/defimon/SKILL.md" in skills
files = [".claude-plugin/plugin.json", ".mcp.json", "README.md", *skills, ".claude-plugin/icon.png"]
dest = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "public/plugin" / f'defimon-claude-plugin-{manifest["version"]}.zip'
with zipfile.ZipFile(dest, "w") as archive:
    for name in files:
        info = zipfile.ZipInfo(name)
        info.external_attr = 0o100644 << 16
        archive.writestr(info, (plugin / name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
print(dest)
