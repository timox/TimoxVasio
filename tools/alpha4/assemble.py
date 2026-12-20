"""Append the local comparison page and pin the expected installed pair."""
from pathlib import Path
import hashlib, json
kit = Path("kit")
m = json.loads(Path("assets/release-manifest.json").read_text(encoding="utf-8-sig"))
sha = "99fd9b25ea55b04de3eb953d133ef6c316bc2466"
assert m["testOnly"] is True and m["guiVersion"] == "1.5.19-alpha.4"
assert all(m[k]["revision"] == sha for k in ("engineBuild","driver","engine","gui"))
assert not m["engineBuild"]["dirty"] and m["driver"]["version"] == "1.2.9"
def digest(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()
pins = {"driver":m["driver"]["sha256"],"engine":m["engineBuild"]["binarySha256"]}
for k,path in [("driver","TimoxVasio.dll"),("engine","TimoxVirtualAsioEngine.exe")]:
    record, = (x for x in m["artifacts"] if x["component"]==k)
    assert record["revision"]==sha and pins[k]==record["sha256"]==digest("checked/"+path)
    assert record["sizeBytes"]==Path("checked",path).stat().st_size
assert digest("driver/TimoxVasio.dll")==pins["driver"]
assert "81843df9c8d6b41a7565d7dd410483718cefc7fa" in (kit/"SOURCE.txt").read_text()
launcher=kit/"Mesure.cmd"
s=launcher.read_text(encoding="ascii")
assert s.count('start "" "%app%"')==1
checks=[]
for k, path in [("driver",r"Steinberg\VirtualASIO\1.2.9\TimoxVasio.dll"),("engine",r"TimoxVasio\resources\backend\TimoxVirtualAsioEngine.exe")]:
    checks.extend([fr'"%SystemRoot%\System32\certutil.exe" -hashfile "%ProgramFiles%\{path}" SHA256 | "%SystemRoot%\System32\findstr.exe" /I /L /C:"{pins[k]}" >nul',
        "if errorlevel 1 (", f"  echo Verification impossible ou {k} different de alpha.4. Garder le jack debranche.",
        "  goto done", ")"])
checks.append("echo Alpha.4 verifiee. Mode demande = %mode%")
launcher.write_bytes(s.replace('start "" "%app%"','\n'.join(checks)+'\nstart "" "%app%"').replace('\n','\r\n').encode('ascii'))
shortcut=launcher.read_text(encoding="ascii")
shortcut=shortcut[:shortcut.index("choice /C ASQ")]+'set "mode=sync"\n'+shortcut[shortcut.index('set "TIMOX_ASIO_SPIN_ONLY="'):]
assert 'set "TIMOX_ASIO_SPIN_ONLY="' in shortcut and 'Alpha.4' in shortcut
(kit/"Test-S.cmd").write_bytes(shortcut.replace("Mesure.cmd","Test-S.cmd").replace("\n","\r\n").encode("ascii"))
(kit/"Diagnostic.html").write_bytes(Path("tools/alpha4/Diagnostic.html").read_bytes())
(kit/"Comparer.html").write_bytes(Path("tools/alpha4/Comparer.html").read_bytes())
with (kit/"LIRE-MOI.txt").open("a",encoding="utf8") as f:
    f.write("\nCette édition vérifie les empreintes de l’installation alpha.4 dans Program Files avant le lancement. Après les deux essais, ouvrir Comparer.html et sélectionner les JSON A et S.\n")
(kit/"SHA256SUMS.txt").write_text("".join(f"{digest(p)}  {p.relative_to(kit)}\n" for p in sorted(kit.rglob("*")) if p.is_file() and p.name!="SHA256SUMS.txt"))
