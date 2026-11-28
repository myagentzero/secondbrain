#!/bin/sh
# On the Echo: start one model on :8091, wait for health, run bench_digest.py, stop it.
# Copy both files to /tmp on the Echo first. Usage: bench_digest.sh <gguf> <label> [ctx]
# Stop the classifier first for models over ~150 MB (sudo rc-service llama-server stop), or they are OOM-killed.
M=$1; L=$2; C=${3:-1024}
cd /srv/models || exit 1
echo "== $L: before load $(grep MemAvailable /proc/meminfo | tr -s ' ')"
llama-server -m "$M" --host 127.0.0.1 --port 8091 -t 3 -c "$C" -np 1 --no-webui --fit off > /tmp/ls-$L.log 2>&1 &
P=$!
i=0; until wget -qO- http://127.0.0.1:8091/health 2>/dev/null | grep -q ok; do
  sleep 1; i=$((i+1))
  if ! kill -0 $P 2>/dev/null; then echo "== $L: server exited during load"; tail -3 /tmp/ls-$L.log; exit 1; fi
  if [ $i -ge 180 ]; then echo "== $L: not healthy after 180s"; kill $P; exit 1; fi
done
echo "== $L: loaded in ${i}s, RSS $(grep VmRSS /proc/$P/status | tr -s ' '), $(grep MemAvailable /proc/meminfo | tr -s ' ')"
timeout 900 python3 -I /tmp/bench_digest.py http://127.0.0.1:8091 "$L" plain; timeout 900 python3 -I /tmp/bench_digest.py http://127.0.0.1:8091 "$L" fewshot
kill $P; wait $P 2>/dev/null
echo "== $L: done, $(grep MemAvailable /proc/meminfo | tr -s ' ')"
