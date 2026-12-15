#!/usr/bin/env bash
# run_experiment.sh -- builds the modules and runs the filtering
# experiment: the SAME module is loaded with different filters and
# the (changing) dmesg output is captured after each load.
#
# Usage:  ./run_experiment.sh          (asks for sudo password once)
#         ./run_experiment.sh 2>&1 | tee experiment_output.txt

set -u
cd "$(dirname "$0")"

# Inside the Docker container we are already root; only use sudo on the bare VM.
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"

echo "===== Kernel / headers check ====="
uname -r
ls -d "/lib/modules/$(uname -r)/build" >/dev/null 2>&1 \
  || { echo "ERROR: kernel headers missing. Install: sudo apt install linux-headers-\$(uname -r)"; exit 1; }

echo "===== Building modules ====="
make clean >/dev/null
make || exit 1

run_case() {
    local label="$1"; shift
    echo
    echo "################################################################"
    echo "# CASE: $label   (insmod proc_monitor.ko $*)"
    echo "################################################################"
    $SUDO rmmod proc_monitor 2>/dev/null
    $SUDO insmod proc_monitor.ko "$@" || { echo "insmod failed"; return; }
    sleep 1
    # Show only the block produced by this load (last complete PROC_MONITOR
    # section), limited to the first few rows plus the summary so the demo
    # stays readable even when no filter is used.
    $SUDO dmesg | awk '
        /PROC_MONITOR: ======== process list/ { show = 1; block = "" }
        show { block = block $0 ORS }
        /PROC_MONITOR: ======== end of list/ { show = 0; last = block }
        END { printf "%s", last }
    ' | awk '
        /PROC_MONITOR: ======== process list/ { print; shown = 0; next }
        /PROC_MONITOR: PID/ { print; next }
        /PROC_MONITOR: matched/ || /PROC_MONITOR: summary ->/ || /PROC_MONITOR: ======== end of list/ { print; next }
        shown < 10 { print; shown++ }
    '
    $SUDO rmmod proc_monitor 2>/dev/null
}

run_case "1. No filter - all processes"                 filter_state=-1
run_case "2. filter_state=1 - Sleeping (S) only"        filter_state=1
run_case "3. filter_state=0 - Running (R) only"         filter_state=0
run_case "4. filter_state=2 - Disk Sleep (D) only"      filter_state=2
run_case "5. filter_state=32 - Zombie (Z) only"         filter_state=32
run_case "6. filter_name=systemd - name containing 'systemd'" filter_name=systemd
run_case "7. Combined: Sleeping + name contains 'bash'" filter_state=1 filter_name=bash

echo
echo "===== Done. Compare the 'matched X of Y' summary line of each case. ====="
