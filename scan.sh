#!/usr/bin/env bash
# scan.sh -- one real insmod -> dmesg -> rmmod cycle for the web frontend.
# Usage: bash scan.sh <filter|basic> <filter_state> [filter_name] [cpu_loaders]
# server.js invokes it through:
#   wsl -d Ubuntu -u root -- bash /mnt/c/.../scan.sh filter 1 bash 0
set -u

MODE="${1:-filter}"
STATE="${2:--1}"
NAME="${3:-}"
LOAD="${4:-0}"

MODDIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" || {
    echo "@@ERROR cannot locate the project directory" >&2
    exit 9
}
cd "$MODDIR" || exit 9

echo "@@KERNEL $(uname -r)"
echo "@@MODE $MODE state=$STATE name=${NAME:-(any)} load=$LOAD"

# Repeated scans must start from a clean slate.
rmmod proc_monitor 2>/dev/null || true
rmmod proc_monitor_basic 2>/dev/null || true

# Optional real CPU load: each `yes` stays in TASK_RUNNING (R), so
# filter_state=0 shows several genuine Running tasks, not just insmod.
LOAD_PIDS=""
cleanup_load() {
    if [ -n "$LOAD_PIDS" ]; then
        # shellcheck disable=SC2086
        kill $LOAD_PIDS 2>/dev/null || true
        LOAD_PIDS=""
    fi
}
trap cleanup_load EXIT
if [ "$LOAD" -gt 0 ] 2>/dev/null; then
    i=0
    while [ "$i" -lt "$LOAD" ] && [ "$i" -lt 16 ]; do
        yes > /dev/null &
        LOAD_PIDS="$LOAD_PIDS $!"
        i=$((i + 1))
    done
    sleep 0.3
fi

if [ "$MODE" = "basic" ]; then
    MODULE="proc_monitor_basic"
    if [ ! -f "$MODDIR/$MODULE.ko" ]; then
        echo "@@ERROR $MODULE.ko not found. Build it with: make" >&2
        exit 3
    fi
    if ! insmod "$MODDIR/$MODULE.ko"; then
        echo "@@ERROR insmod $MODULE.ko failed" >&2
        exit 4
    fi
else
    MODULE="proc_monitor"
    if [ ! -f "$MODDIR/$MODULE.ko" ]; then
        echo "@@ERROR $MODULE.ko not found. Build it with: make" >&2
        exit 3
    fi
    if [ -n "$NAME" ]; then
        if ! insmod "$MODDIR/$MODULE.ko" filter_state="$STATE" filter_name="$NAME"; then
            echo "@@ERROR insmod $MODULE.ko failed (filter_state=$STATE filter_name=$NAME)" >&2
            exit 4
        fi
    else
        if ! insmod "$MODDIR/$MODULE.ko" filter_state="$STATE"; then
            echo "@@ERROR insmod $MODULE.ko failed (filter_state=$STATE)" >&2
            exit 4
        fi
    fi
fi

echo "@@LOADED $(grep -c "^$MODULE " /proc/modules 2>/dev/null || true)"

# The init function logs the whole snapshot synchronously, so the module
# can be unloaded immediately after insmod returns.
rmmod "$MODULE" 2>/dev/null || true
echo "@@UNLOADED $(grep -c "^$MODULE " /proc/modules 2>/dev/null || true)"

# Stop the temporary CPU loaders before returning to the UI.
cleanup_load

echo "@@DMESG_BEGIN"
dmesg | grep 'PROC_MONITOR:' | tail -n 1000
echo "@@DMESG_END"
