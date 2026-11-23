#!/bin/bash
# Runs every test and prints one line per suite. Usage: bash test/run-all.sh [logdir]
cd "$(dirname "$0")/.." || exit 1
LOG="${1:-/tmp/conclave-test-logs}"; mkdir -p "$LOG"; fail=0
for t in test/unit-*.mjs test/e2e*.mjs bridge/test/run.mjs bridge/test/build.mjs bridge/test/ios.mjs; do
  n=$(basename "$(dirname "$t")")-$(basename "$t" .mjs)
  if timeout 600 node "$t" > "$LOG/$n.log" 2>&1; then echo "PASS $n"; else echo "FAIL $n (see $LOG/$n.log)"; fail=1; fi
done
exit $fail
