"""Build and verify the Renoise tool using the Python standard library."""
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parent
source = root / "src"
manifest = ElementTree.parse(source / "manifest.xml").getroot()
assert manifest.tag == "RenoiseScriptingTool" and manifest.get("doc_version") == "0"
assert manifest.findtext("ApiVersion") == "6.2"
assert manifest.findtext("Category") == "Mixing" and manifest.findtext("Platform") == "Windows"
tool_id = manifest.findtext("Id")
assert tool_id == "com.timoxvasio.scfx"
output = root / (tool_id + ".xrnx")
files = {p.relative_to(source).as_posix(): p for p in source.rglob("*") if p.is_file()}
files.update({"LICENSE": root.parents[1] / "LICENSE", "README.md": root / "README.md",
              "README.en.md": root / "README.en.md"})
with ZipFile(output, "w") as archive:
    for name, file in sorted(files.items()):
        info = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        archive.writestr(info, file.read_bytes())
with ZipFile(output) as archive:
    assert archive.testzip() is None
    assert {"main.lua", "manifest.xml", "supervisor.mjs", "routing.mjs", "fx.scd",
            "SystemOverwrites/SessionStartup.sc", "README.md", "README.en.md", "LICENSE"} == set(archive.namelist())
    assert all(archive.read(k) == v.read_bytes() for k, v in files.items())
print(output)
