#!/usr/bin/env bash
# scan.sh -- one real insmod -> dmesg -> rmmod cycle for the web frontend.
# Usage: bash scan.sh <filter|basic> <filter_state> [filter_name]
# server.js invokes it through:
#   wsl -d Ubuntu -u root -- bash /mnt/c/.../scan.sh filter 1 bash
set -u

MODE="${1:-filter}"
STATE="${2:--1}"
NAME="${3:-}"

MODDIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" || {
    echo "@@ERROR cannot locate the project directory" >&2
    exit 9
}
cd "$MODDIR" || exit 9

echo "@@KERNEL $(uname -r)"
echo "@@MODE $MODE state=$STATE name=${NAME:-(any)}"

# Repeated scans must start from a clean slate.
rmmod proc_monitor 2>/dev/null || true
rmmod proc_monitor_basic 2>/dev/null || true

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

echo "@@DMESG_BEGIN"
dmesg | grep 'PROC_MONITOR:' | tail -n 1000
echo "@@DMESG_END"
