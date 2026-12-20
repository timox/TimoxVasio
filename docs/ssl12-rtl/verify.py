"""Recompute the published SSL 12 series from the individual detections."""
import json
from pathlib import Path
from statistics import median

root = Path(__file__).parent / "results"


def read(mode, filename):
    report = json.loads((root / filename).read_bytes())
    if report["mode"] != mode or "error" in report or (
        mode == "B" and report.get("restoredBuffer") is not True
    ):
        raise ValueError(filename)
    runs = report["runs"]
    if [r["bufferFrames"] for r in runs] != [512, 256, 128, 64]:
        raise ValueError("Unexpected buffer sequence")
    values = {}
    for run in runs:
        n = run["bufferFrames"]
        driver = "SSL ASIO Driver 1" if mode == "A" else "TimoxVasio"
        if (run["mode"], run["driver"], run["sampleRate"]) != (mode, driver, 48000):
            raise ValueError((filename, n))
        frames = []
        for p in run["pulses"]:
            valid = 0 < p["frames"] < 4800 and p["correlation"] > .45 and p["peak"] > .00001
            if not valid or not p["valid"]:
                raise ValueError((filename, n, p))
            frames.append(p["frames"])
        m = median(frames)
        actual = len(frames), min(frames), m, max(frames), m / 48
        saved = tuple(run[k] for k in ("valid", "minFrames", "medianFrames", "maxFrames", "medianMs"))
        if actual != saved or len(frames) != 12 or min(frames) != max(frames):
            raise ValueError((filename, n, actual, saved))
        values[n] = int(m)
    return values


a = read("A", "RTL-A-24717218.json")
b = read("B", "RTL-B-24767921.json")
print("buffer,A_frames,B_frames,delta_frames,A_ms,B_ms,delta_ms")
for n in sorted(a):
    d = b[n] - a[n]
    print(f"{n},{a[n]},{b[n]},{d},{a[n]/48:.6f},{b[n]/48:.6f},{d/48:.6f}")
