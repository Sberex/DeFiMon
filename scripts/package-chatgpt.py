"""Build the OpenAI upload archive from an explicit file list."""
from pathlib import Path
import json
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
plugin = root / "plugin"
manifest = json.loads((plugin / ".codex-plugin/plugin.json").read_text())
interface = manifest["interface"]
review = manifest["extensions"]["com.openai"]["review"]
cases = review["test_cases"]
servers = json.loads((plugin / manifest["mcpServers"]).read_text())["mcpServers"]
assert len(servers) == 1 and servers["defimon"]["url"] == "https://mcp.sberex.com/mcp"
assert servers["defimon"]["extensions"]["com.openai"]["auth"] == {"type": "none"}
assert interface["category"] == "Finance"
for field, limit in (("displayName",30), ("shortDescription",30), ("longDescription",4000), ("developerName",80)):
    assert 0 < len(interface[field]) <= limit
prompts = interface["defaultPrompt"]
assert 0 < len(set(prompts)) == len(prompts) <= 3
assert all(0 < len(p) <= 128 and "\n" not in p and "@" not in p for p in prompts)
assert len(cases["positive"]) == 5 and len(cases["negative"]) == 3
assert {p["tools_triggered"] for p in cases["positive"]} == {"get_portfolio","get_safety_score","get_best_positions","get_rewards","find_markets"}
for url in [review["demo_recording_url"], *(interface[k] for k in ("supportURL","termsOfServiceURL","privacyPolicyURL"))]:
    assert url.startswith("https://app.sberex.com/plugin/")
    assert (root / "public/plugin" / url.split("/")[-1]).is_file()
assert interface["logo"] == interface["composerIcon"] == "./assets/icon.png"
icon = (plugin / "assets/icon.png").read_bytes()
assert icon.startswith(b"\x89PNG\r\n\x1a\n") and len(icon) <= 10000
assert int.from_bytes(icon[16:20],"big") == int.from_bytes(icon[20:24],"big") >= 256
dest = Path(sys.argv[1]) if len(sys.argv)>1 else root / "public/plugin" / f'DeFiMon-{manifest["version"]}.zip'
with zipfile.ZipFile(dest,"w") as archive:
    for name in [".codex-plugin/plugin.json", ".mcp.json", "assets/icon.png"]:
        info = zipfile.ZipInfo(name)
        info.external_attr = 0o100644 << 16
        archive.writestr(info,(plugin/name).read_bytes(),compress_type=zipfile.ZIP_DEFLATED)
print(dest)
