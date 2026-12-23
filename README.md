# Experiment 23 — Kernel Module for Process Monitoring

**Course:** Operating Systems Lab
**Problem:** Develop a Linux kernel module that identifies and logs information about currently running processes (PID, name, state). *Experiment:* modify the module to filter processes by state/other properties and observe how the output changes.

## 1. Requirement / Environment

* Ubuntu 22.04+ — bare-metal, VirtualBox VM, or WSL2 (with matching kernel headers/source). Kernel modules cannot be compiled or loaded on Windows itself.
* Root privileges (`sudo`).
* Kernel headers matching the running kernel: `sudo apt update && sudo apt install -y build-essential linux-headers-$(uname -r)`

### WSL2 on Windows (no VM needed)
WSL2 runs a real Linux kernel, so real kernel modules can be built and loaded there. Microsoft's WSL2 kernel does not provide matching `linux-headers-*` packages, so build the matching kernel source once (example for WSL2 kernel `6.6.87.2-microsoft-standard-WSL2`):

```bash
# inside `wsl -d Ubuntu`
sudo apt update
sudo apt install -y build-essential flex bison libssl-dev libelf-dev bc \
                    dwarves cpio zstd git kmod rsync gcc-13

git clone --depth 1 -b linux-msft-wsl-6.6.87.2 \
    https://github.com/microsoft/WSL2-Linux-Kernel.git ~/wsl-kernel
cd ~/wsl-kernel
zcat /proc/config.gz > .config
make olddefconfig
# gcc-13: GCC 15 defaults to C23, which breaks the Linux 6.6 realmode build
# LOCALVERSION=: stops the build appending '+' so vermagic matches `uname -r`
# This first build can take 20-40 minutes and also creates Module.symvers.
make CC=gcc-13 HOSTCC=gcc-13 LOCALVERSION= -j$(nproc) vmlinux modules
sudo ln -sfn ~/wsl-kernel /lib/modules/$(uname -r)/build
```

Then build and load the modules normally from the repository folder:
```bash
cd ~/os-lab-experiment-23   # or your project folder
make clean && make
sudo insmod proc_monitor_basic.ko
sudo dmesg | grep PROC_MONITOR | tail -n 20
sudo rmmod proc_monitor_basic
```
(Adjust the tag/branch `linux-msft-wsl-6.6.87.2` if your `uname -r` differs.)

## 2. Theory

### 2.1 task_struct
Every process/thread in Linux is represented by a `struct task_struct` (defined in `include/linux/sched.h`). Key fields: `pid`, `comm` (name), `state` / `__state` (renamed in 6.x kernels), `real_parent`, `prio`, `uid`, `tasks` (links to global list).

Key APIs:
* `for_each_process(t)`: Walks `init_task.tasks` (all threads in system).
* `rcu_read_lock()` / `rcu_read_unlock()`: Protect the RCU walk of the task list. On modern kernels `tasklist_lock` is not exported to loadable modules, so the traversal runs inside an RCU read-side critical section (no sleeping allowed).
* `task_ppid_nr(t)`: RCU-safe parent PID lookup.
* `get_task_comm(buf, t)`: Safely copies task name.

### 2.2 Process States (Bitmask)
| Flag | State | ps letter | Meaning |
|---|---|---|---|
| 0 | TASK_RUNNING | R | Runnable / On CPU |
| 1 | TASK_INTERRUPTIBLE | S | Sleeping (can wake) |
| 2 | TASK_UNINTERRUPTIBLE | D | Disk Sleep |
| 4 | __TASK_STOPPED | T | Stopped |
| 32 | EXIT_ZOMBIE | Z | Zombied |

### 2.3 Kernel Logging
`pr_info()` / `printk()` write to the kernel ring buffer, visible via `dmesg`. Every log line in this module is prefixed with `PROC_MONITOR:`.

## 3. Procedure

### Step 1 — Basic module (log all)
```bash
make
sudo insmod proc_monitor_basic.ko
sudo dmesg | grep PROC_MONITOR
sudo rmmod proc_monitor_basic
```

### Step 2 — Filtering experiment
The filter version takes module parameters (`filter_state`, `filter_name`):
```bash
sudo insmod proc_monitor.ko filter_state=1       # Sleeping only
sudo insmod proc_monitor.ko filter_state=0       # Running only
sudo dmesg | grep PROC_MONITOR | tail -n 20      # view latest output
sudo rmmod proc_monitor
```
(See `run_experiment.sh` for automation).

### Step 3 — Real web dashboard (optional)
`monitor.html` is an offline visual simulation. For a frontend backed by the
real module, use `monitor_real.html` with `server.js`: every scan really runs
`insmod` → `dmesg` → `rmmod` in Ubuntu WSL2, then displays that output.

Requirements: modules already built (`make`) and Node.js on Windows.

```powershell
# from the project folder in PowerShell
node server.js
# then open http://127.0.0.1:8090
```

Or just double-click `start_frontend.bat`.

* The backend runs `scan.sh` as root via `wsl -d Ubuntu -u root -- bash ...`.
  Scans are serialized, and the module is unloaded after every capture, so
  `lsmod` stays clean.
* The page is **live by default**: it opens a Server-Sent Events stream
  (`/api/live`) and the backend performs a fresh real scan every 2 seconds,
  pushing each result (shown as `LIVE #1`, `LIVE #2`, …). The table and dmesg
  terminal update without clicking anything.
* Controls: `filter_state`, `filter_name`, **Live stream** toggle, basic
  module, CPU-load demo. Changing a filter while live restarts the stream with
  the new options; uncheck **Live stream** to pause, then use **Apply filters &
  capture** for a one-shot snapshot (`/api/scan`).
* API endpoints: `/api/info` (kernel/build status), `/api/scan` (one scan),
  `/api/live` (SSE stream; optional `interval=1000..10000`, default `2000`).
* No mock data: the terminal shows the real `dmesg` lines and the table is
  built from the real `task_struct` walk.
* On an idle system, `filter_state=0` normally matches only `insmod` itself.
  Tick **Add CPU load** to spawn three temporary `yes` processes, so the table
  shows several genuine Running (R) tasks; they are killed after the scan.
* Stop the backend by closing its window or running `stop_frontend.bat`.

## 4. Viva Questions
1. **What is `task_struct`?** The process descriptor — holds all info for one process.
2. **Why `rcu_read_lock()` instead of `tasklist_lock`?** Modern kernels do not export `tasklist_lock` to modules; the task list is RCU-protected, so `rcu_read_lock()` keeps each `task_struct` alive during the `for_each_process()` walk.
3. **What is zombie process?** Exited but parent hasn't reaped it via `wait()`.
4. **Why bitmask for state?** Allows representing multiple conditions (e.g. traced+stopped).
5. **How to fix "Invalid module format"?** Build against the exact kernel version currently running.
