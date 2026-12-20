"""Isolated Windows Actions VM only. Never change a workstation configuration."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.request

if os.getenv("RUNNER_ENVIRONMENT") != "github-hosted" or os.name != "nt":
    raise SystemExit("Requires a disposable GitHub-hosted Windows runner")

driver = Path("gui/artifacts/driver/TimoxVasio.dll").resolve()
engine, = Path("app").rglob("TimoxVirtualAsioEngine.exe")
for binary, expected in [
    (driver, "e03c4b0f5730b5e287badcb130ac7dbde3fc324b13bdf2d394bacee2b135634b"),
    (engine, "8e03cc4b31c80fce174700da08d2f25be0f5fbda8ad1bf148fe39b97f8e10153"),
]:
    if hashlib.sha256(binary.read_bytes()).hexdigest() != expected:
        raise SystemExit(f"Unexpected binary: {binary}")

folder = Path(os.environ["LOCALAPPDATA"]) / "TimoxVasio"
folder.mkdir()
Path("results").mkdir()
(folder / "configuration.json").write_text(json.dumps(dict(
    version=1, physicalDriverId=None, clockSource={"kind": "software"},
    sampleRate=48000, bufferFrames=256, routes=[])))
installed = Path(os.environ["ProgramFiles"]) / "Steinberg/VirtualASIO/1.2.9"
installed.mkdir(parents=True)
shutil.copy2(driver, installed)
register = ["cmd.exe", "/d", "/c", "install\\register_drivers.cmd"]
subprocess.run(register + ["install"], check=True)
try:
    with subprocess.Popen([engine.resolve()]) as proc:
        try:
            for attempt in range(40):
                if proc.poll() is not None:
                    raise RuntimeError(f"Engine exited with {proc.returncode}")
                try:
                    with urllib.request.urlopen("http://127.0.0.1:52525/api/v1/state", timeout=2) as res:
                        state = json.load(res)["engine"]
                    if state.get("sampleRate") == 48000:
                        break
                except OSError:
                    pass
                time.sleep(0.5)
            else:
                raise RuntimeError("Engine not ready")
            print(state, flush=True)
            dest = Path("build/Release")
            shutil.copy2("tools/vasio-probe/thresholds.json", dest)
            out = dest / "Resultats"
            out.mkdir()
            subprocess.run([str((dest / "vasio-series.exe").resolve()),"ci","512","256","128","64"],cwd=dest,check=True,timeout=120)
            assert sorted(json.loads(f.read_text())["bufferFrames"] for f in out.glob("*.json")) == [64,128,256,512]
            subprocess.run([str((dest / "ssl-rtl.exe").resolve()),"ci","line3-2"],cwd=dest,check=True,timeout=100)
            report=json.loads(next(dest.glob("RTL-ci*.json")).read_text())
            assert all(r["medianFrames"]==r["bufferFrames"] for r in report["runs"])
            with urllib.request.urlopen("http://127.0.0.1:52525/api/v1/state",timeout=3) as res:
                assert json.load(res)["engine"]["bufferFrames"] == 256
        finally:
            proc.terminate()
finally:
    subprocess.run(register + ["uninstall"], check=True)
