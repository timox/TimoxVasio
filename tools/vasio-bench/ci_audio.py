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
    (driver, "3f50f5900be1e026cdf550f6305e94b7d5421c318db0cc72011271fc1c436415"),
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
installed = Path(os.environ["ProgramFiles"]) / "Steinberg/VirtualASIO/1.2.10"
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
            for n, sizes in enumerate(["64,128,256,512", "512,256,128,64", "128,512,64,256"], 1):
                output = Path(f"results/run-{n}.json")
                result = subprocess.run(["build/Release/vasio-bench.exe", "--buffers", sizes,
                                         "--seconds", "20", "--output", output], timeout=200, check=True)
                report = json.loads(output.read_text(encoding="utf-8-sig"))
                if not report.get("restored") or len(report["runs"]) != 4 or any(
                        not run.get("latency", {}).get("measured") for run in report["runs"]):
                    raise RuntimeError(f"Incomplete measurement, exit {result.returncode}")
        finally:
            proc.terminate()
finally:
    subprocess.run(register + ["uninstall"], check=True)
