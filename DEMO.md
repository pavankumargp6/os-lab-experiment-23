# Demo Cheat-Sheet — Experiment 23 (3–5 minutes)

**Setup before examiner arrives:** Ubuntu (VM or WSL2 terminal) open, terminal
full-screen, code folder open, headers already installed, run `sudo -v` once.

---

## 0. Pre-checks (30 sec)

```bash
uname -r
ls /lib/modules/$(uname -r)/build     # headers exist?
ls *.c Makefile                       # proc_monitor*.c present
```

Say: *"Modules must be built against the running kernel, so we first
confirm the headers match `uname -r`."*

## 1. Explain the code (1 min) — `gedit proc_monitor_basic.c &` or `cat`

Point at these 4 lines only:

- `for_each_process(task)` — walks `init_task.tasks` (every process)
- `rcu_read_lock()` — keeps each task alive while the RCU-protected list is walked (`tasklist_lock` is not exported to modules on modern kernels)
- `get_task_comm(comm, task)` + `task->pid` — name & PID from `task_struct`
- `pr_info("PROC_MONITOR: ...")` — kernel logging → `dmesg`

Say: *"Each process is a `task_struct`; we log PID, name, UID, priority and
the state bitmask, converted to ps letters — R/S/D/T/Z…"*

## 2. Build (20 sec)

```bash
make clean && make
ls -lh *.ko
```

Say: *"`obj-m` in the Makefile builds out-of-tree `.ko` modules; vermagic
must match the running kernel or `insmod` will reject it."*

## 3. Load basic module → all processes (1 min)

```bash
sudo insmod proc_monitor_basic.ko
sudo dmesg | grep PROC_MONITOR | head -30
```

Say: *"`insmod` calls `module_init()`. Every line is taken directly from the
live `task_struct` list — PID 1 is systemd, and so on. The last PROC_MONITOR
line shows the total count."*

```bash
sudo rmmod proc_monitor_basic
```

## 4. THE EXPERIMENT — filtering (1.5 min)

Load the filterable module with different parameters; narrate the
`matched X of Y` line changing:

```bash
sudo insmod proc_monitor.ko filter_state=1     # Sleeping (S) only
sudo dmesg | grep PROC_MONITOR | tail -5
sudo rmmod proc_monitor

sudo insmod proc_monitor.ko filter_state=0     # Running (R) only — very few
sudo dmesg | grep PROC_MONITOR | tail -5
sudo rmmod proc_monitor
```

Say: *"State is a bitmask — `TASK_RUNNING` is 0, so running is matched by
equality, sleeping by `state & 1`. The filter skips non-matching tasks, so
the output shrinks but total Y stays the same."*

### (Optional, impressive) Show the live web dashboard

In Windows PowerShell, from the project folder:

```powershell
node server.js
```

Open <http://127.0.0.1:8090>. The page starts in **live** mode: a real scan
runs every 2 seconds (`LIVE #1`, `LIVE #2`, …) and the table plus dmesg
terminal update on their own. Say: *"This page is not a mock-up — each tick
calls `insmod` through WSL2, reads the real `dmesg` ring buffer, then unloads
the module. The table and terminal come from live `task_struct` data."*

Change `filter_state` (sleeping, running, zombie) or type a name; the live
stream restarts with the new filter and the matched count/table change
immediately. Uncheck **Live stream** to pause, then click **Apply filters &
capture** for a one-shot snapshot. Click **Run basic module** to load
`proc_monitor_basic.ko` once (all processes).

Say: *"On a mostly idle machine, `state == 0` (Running) matches mainly the
`insmod` process itself. Tick **Add CPU load** to start three temporary `yes`
processes — the next scan then shows several real R-state tasks, and they are
killed as soon as the snapshot is captured."*

### (Optional, impressive) Create a real zombie / stopped process

```bash
cat > z.c <<'EOF'
#include <unistd.h>
#include <stdlib.h>
int main(){ if(fork()==0) _exit(0); sleep(60); return 0; }
EOF
gcc z.c -o z && ./z &
sudo insmod proc_monitor.ko filter_state=32    # Zombie (Z)
sudo dmesg | grep PROC_MONITOR | tail -5
sudo rmmod proc_monitor; kill %1
```

Say: *"The child exited but the parent hasn't `wait()`ed — a real zombie
now shows up in both `dmesg` and `ps` as `<defunct>`."*

Stopped (`T=4`): `sleep 1000 & kill -STOP %1` then `filter_state=4`.

## 5. Cleanup & close (30 sec)

```bash
lsmod | grep proc_monitor        # empty — module fully unloaded
make clean
```

Closing lines for examiner:

- *"Walking the list uses `rcu_read_lock()` — `tasklist_lock` is not exported
  to modules on modern kernels, and RCU keeps each task alive mid-walk."*
- *"Output goes to the ring buffer (`dmesg`), not stdout — kernel has no
  user-space I/O."*
- *"Risk: a NULL deref here panics the whole machine, unlike a user program."*

---

## If something fails during demo

| Problem | Fix |
|---|---|
| `Invalid module format` | Headers ≠ running kernel — `sudo apt install linux-headers-$(uname -r)`, reboot, `make` again |
| `Module already loaded` | `sudo rmmod proc_monitor` then retry |
| No output in dmesg | `sudo dmesg \| tail -20` — look for the load error |
| Filter shows 0 lines | Normal for zombies/running on idle VM — use §4's `z.c` demo |
| Permission denied | `sudo -v` once at start |
