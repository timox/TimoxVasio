#!/bin/bash
# Only in an isolated PipeWire session. Explicitly changes the graph quantum.
set -eu
test "${1:-}" = --private-lab || { echo "Requires --private-lab and a fresh isolated graph" >&2; exit 2; }
dir=$(mktemp -d)
echo "Evidence in $dir"
children=()
cleanup(){
    for pid in "${children[@]}"; do kill "$pid" 2>/dev/null || true; done
    pw-metadata -n settings 0 clock.force-quantum 0
}
trap cleanup EXIT
for i in a b; do
    timox-link --json "$i" start "Lab-$i" >"$dir/$i.log" &
    children+=("$!")
done
sleep 2
for i in a b; do timox-link --json "$i" publish "Test-$i" 2 --share-session; done
sleep 2
for i in a b; do
    other=a
    if [[ $i = a ]]; then other=b; fi
    id=$(timox-link --json "$i" list | python3 -c '
import sys,json
peer, = json.load(sys.stdin).values()
channel, = peer["channels"]
assert peer["peerName"]=="Lab-"+sys.argv[1] and channel["name"]=="Test-"+sys.argv[1]
print(channel["id"])' "$other")
    timox-link --json "$i" subscribe "$id" 2 80
    python3 -c "import struct;open('$dir/$i.raw','wb').write(struct.pack('<hh',*((400,-800) if '$i'=='a' else (-300,700)))*48000*60)"
    pw-cat --raw --latency 256 -p --target 0 --format s16 --channels 2 -P "{ node.name = gen$i }" - <"$dir/$i.raw" &
    children+=("$!")
    pw-cat --raw --latency 256 -r --target 0 --format s16 --channels 2 -P "{ node.name = rec$i }" - >"$dir/rec$i.raw" &
    children+=("$!")
done
sleep 1
pw-link -o
pw-link -i
for i in a b; do
    for c in FL FR; do
        pw-link gen$i:output_$c timox-$i-send:input_$c
        pw-link timox-$i-receive:output_$c rec$i:input_$c
    done
done
for q in 256 512; do
    pw-metadata -n settings 0 clock.force-quantum "$q"
    sleep 4
    for i in a b; do timox-link --json "$i" status; done
done
python3 - "$dir" <<'PY'
import collections,struct,sys
for i,expected in [('a',(-300,700)), ('b',(400,-800))]:
    data=open(sys.argv[1]+'/rec'+i+'.raw','rb').read()
    counts=collections.Counter(struct.iter_unpack('<hh',data))
    print(i,len(data)//4,counts.most_common(5))
    assert counts[expected]>48000
PY
