#!/bin/bash
# Machine dédiée uniquement. Graphe PipeWire neuf, sans interface physique ni autre participant.
set -eu
test "${1:-}" = --private-lab || exit 2
tmp=$(mktemp -d)
echo "Fichiers de mesure $tmp"
cd "$tmp"
children=()
cleanup(){
    for pid in "${children[@]}"; do kill "$pid" 2>/dev/null || true; done
    pw-metadata -n settings 0 clock.force-quantum 0
}
trap cleanup EXIT
for i in a b; do
    timox-link "$i" start "Lab-$i" >"$i.log" &
    children+=("$!")
done
sleep 2
for i in a b; do timox-link "$i" publish "Test-$i" 2 --share-session; done
sleep 2
for i in a b; do
    other=a
    if [[ $i = a ]]; then other=b; fi
    id=$(timox-link "$i" list | python3 -c '
import sys,json
peer, = json.load(sys.stdin).values()
channel, = peer["channels"]
assert peer["peerName"]=="Lab-"+sys.argv[1] and channel["name"]=="Test-"+sys.argv[1]
print(channel["id"])' "$other")
    timox-link "$i" subscribe "$id" 2 80
done
pw-metadata -n settings 0 clock.force-quantum 512
python3 - <<'PY'
import struct
# Impulsions numérotées pour ne pas associer un retour à une autre émission.
with open('in.raw','wb') as f:
 for i in range(1,90):
  f.write(struct.pack('<hh',500+i,-1000-i)*48+bytes(4*47952))
PY
pw-cat --raw --latency 512 -p --target 0 --format s16 --channels 2 -P '{ node.name = gen }' - <in.raw &
children+=("$!")
pw-cat --raw --latency 512 -r --target 0 --format s16 --channels 2 -P '{ node.name = rec }' - >out.raw &
children+=("$!")
sleep 1
for c in FL FR; do
    pw-link gen:output_$c timox-a-send:input_$c
    pw-link timox-b-receive:output_$c timox-b-send:input_$c
done
pw-link gen:output_FL rec:input_FL
pw-link timox-a-receive:output_FL rec:input_FR
cpu(){
  python3 - "${children[0]}" "${children[1]}" <<'PY'
import os,time,sys
print(time.monotonic(),*[sum(map(int,open('/proc/'+pid+'/stat').read().split()[13:15]))/os.sysconf('SC_CLK_TCK') for pid in sys.argv[1:]])
PY
}
cpu >cpu.txt
sleep 60
cpu >>cpu.txt
for i in a b; do timox-link "$i" status; done
python3 - <<'PY'
import struct,statistics,math
a,b={},{}
for i,(l,r) in enumerate(struct.iter_unpack('<hh',open('out.raw','rb').read())):
 if 500<l<590:a.setdefault(l,i)
 if 500<r<590:b.setdefault(r,i)
d=[(b[k]-a[k])/48 for k in sorted(a.keys()&b.keys())]
print('reference',len(a),'absent',sorted(a.keys()-b.keys()),'RTT_ms',d)
print('median_ms',statistics.median(d),'p95_ms',sorted(d)[math.ceil(.95*len(d))-1])
x,y=[list(map(float,l.split())) for l in open('cpu.txt')]
print('cpu_pct_one_core_a_b',[(y[i]-x[i])*100/(y[0]-x[0]) for i in (1,2)])
PY
