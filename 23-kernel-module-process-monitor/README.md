# Experiment 23 — Kernel Module for Process Monitoring

**Course:** Operating Systems Lab
**Problem:** Develop a Linux kernel module that identifies and logs information about
currently running processes (PID, name, state). *Experiment:* modify the module to
filter processes by state/other properties and observe how the output changes.

**Files in this folder**

| File | Purpose |
|---|---|
| `proc_monitor_basic.c` | Step 1 — basic module, logs **all** processes |
| `proc_monitor.c` | Step 2 — filterable module (state + name filters, module params) |
| `Makefile` | Out-of-tree build (`make`, `make clean`, `make log`, …) |
| `run_experiment.sh` | Runs all filter cases and captures dmesg output for the record |
| `Dockerfile` | Optional: builds/runs the experiment in a `--privileged` container **on a Linux host** (see §1.1) |

---

## 1. Requirement / Environment

* Ubuntu 22.04 (or any modern Debian/Ubuntu) inside a **VirtualBox VM** —
  kernel modules cannot be compiled or loaded on Windows itself.
* Root privileges (`sudo`).
* Kernel headers matching the running kernel (mandatory for out-of-tree builds):

```bash
sudo apt update
sudo apt install -y build-essential linux-headers-$(uname -r)
```

> A **VirtualBox** VM is required: the guest kernel must be one that is running
> (`uname -r`), and the headers must match it exactly.

### 1.1 Can we use Docker?

**Yes, but only on a Linux host** — Docker containers are built around
**the host kernel**: a container shares the host's kernel, so a `--privileged`
container can `insmod` a module into the *host* kernel and `dmesg` shows the
same ring buffer.

**No on Docker Desktop for Windows**, which runs containers on Microsoft's
**WSL2 kernel** — a custom kernel with no matching `linux-headers` package,
so the `.ko`'s version magic would never match and `insmod` fails with
`Invalid module format`. On Windows, either (a) use the plain VirtualBox
Ubuntu VM, or (b) a genuine Linux machine running Docker.

On a Linux host, the Dockerfile mounts the host's module headers and runs the
experiment inside a privileged container (safe because the container only
reads them; the module is loaded into the host kernel):

```bash
docker build -t osmod-builder .
sudo docker run --rm --privileged \
  -v "$(pwd)":/work \
  -v /lib/modules:/lib/modules:ro \
  osmod-builder bash -lc "cd /work && ./run_experiment.sh" 2>&1 | tee experiment_output.txt
```

> ⚠️ `--privileged` shares the host kernel — **never run this on a busy /
> shared production host**; a bug in the module would panic the host, not
> just the container.

---

## 2. Theory

### 2.1 task_struct

Every process/thread in Linux is represented by a **`struct task_struct`**
(defined in `include/linux/sched.h`). It is the central kernel data structure for
process management and holds, among ~200 fields:

* `pid` — process ID
* `comm` — command name (16 bytes, truncated to 15 chars + '\0')
* `state` / `__state` — current scheduling state (renamed in 6.x kernels)
* `real_parent` — pointer to parent `task_struct`
* `prio` / `static_prio` — scheduling priority
* `cred` — credentials (UID/GID)
* `tasks` — `list_head` linking the task into the global process list

Key functions used by the module:

| API | Meaning |
|---|---|
| `for_each_process(t)` | Macro that walks `init_task.tasks`, a circular `list_head` containing **every** thread in the system |
| `tasklist_lock` | Read/write lock that **must** be held while walking that list |
| `get_task_comm(buf, t)` | Safely copies `t->comm` into a buffer |
| `task_pid_vnr(t)` | Returns the visible PID of a task |
| `task_uid(t)` | Returns the real UID of the task |

Because the task list can change at any time (process creation/exit), the walk is
protected by `read_lock(&tasklist_lock)` / `read_unlock(&tasklist_lock)`.

### 2.2 Process states

A task's state is a bitmask (see `task_state_t` in `include/linux/sched.h`).
The letters shown in `ps` / `top` map to these flags:

| Flag (value) | State | `ps` letter | Meaning |
|---|---|---|---|
| `TASK_RUNNING` (0) | Running / Runnable | **R** | On CPU or on a run queue |
| `TASK_INTERRUPTIBLE` (1) | Sleeping | **S** | Waiting for an event, can be woken by a signal |
| `TASK_UNINTERRUPTIBLE` (2) | Uninterruptible sleep | **D** | Usually waiting on disk I/O, signals ignored |
| `__TASK_STOPPED` (4) | Stopped | **T** | Stopped by SIGSTOP / debugger |
| `__TASK_TRACED` (8) | Traced | t | Traced by a debugger (ptrace) |
| `EXIT_ZOMBIE` (32) | Zombie | **Z** | Exited, but parent has not reaped it |
| `TASK_DEAD` (64) | Dead | X | About to be destroyed |

Because `state` is a **bitmask**, a filter such as `filter_state=3`
(`TASK_INTERRUPTIBLE | TASK_UNINTERRUPTIBLE`) matches processes in *either*
sleep state. The running state is special: value 0 means "no bits set",
so it can only be matched by an *exact* equality test — the module handles
this explicitly in `matches_filter()`.

### 2.3 Kernel data structures / module lifecycle

* The module is an **out-of-tree kernel object**: `obj-m += module.o` in the
  Makefile tells the in-kernel build system to compile it against
  `/lib/modules/$(uname -r)/build`.
* `module_init(fn)` registers the init function, `module_exit(fn)` the cleanup
  function. The kernel calls init on `insmod`, exit on `rmmod`.
* `MODULE_LICENSE("GPL")` — a GPL license is required to use GPL-only kernel
  symbols; without it, loading would fail with a taint/error.

### 2.4 Kernel logging

`pr_info()` / `printk()` write to the **kernel ring buffer**, visible via:

```bash
dmesg                      # whole ring buffer
journalctl -k              # kernel messages from journald
/var/log/kern.log          # if rsyslog is enabled
```

`dmesg` output is the natural "console" for a kernel module — it has no
user-space stdin/stdout. Every log line in this module is prefixed with
`PROC_MONITOR:` so it can be grepped out of the buffer.

---

## 3. Procedure

### Step 1 — Basic module (log all processes)

```bash
cd 23-kernel-module-process-monitor
make            # builds proc_monitor_basic.ko and proc_monitor.ko
sudo insmod proc_monitor_basic.ko
sudo dmesg | grep PROC_MONITOR
sudo rmmod proc_monitor_basic
```

**Expected behaviour:** one line per process (PID, PPID, name, UID, priority,
state + numeric state value), plus a header and a total count.

### Step 2 — Filtering experiment (same module, different parameters)

The filter version takes module parameters, so no recompilation is needed
to change the filter:

```bash
sudo insmod proc_monitor.ko                                # all processes
sudo insmod proc_monitor.ko filter_state=1                 # Sleeping only
sudo insmod proc_monitor.ko filter_state=0                 # Running only
sudo insmod proc_monitor.ko filter_state=32                # Zombies only
sudo insmod proc_monitor.ko filter_name=systemd            # name match
sudo insmod proc_monitor.ko filter_state=1 filter_name=bash
```

or run every case at once and save the output for the record:

```bash
chmod +x run_experiment.sh
./run_experiment.sh 2>&1 | tee experiment_output.txt
```

> **Hard-coded variant (classic submission):** insert the following into
> `proc_monitor_basic.c` inside the loop and rebuild — no module params:
>
> ```c
> #define FILTER_STATE  TASK_INTERRUPTIBLE   /* change to test other states */
> ...
> if ((TASK_STATE(task) & FILTER_STATE) == 0)
>     continue;                  /* skip non-matching processes */
> ```

---

## 4. Expected Output (typical, trimmed)

**Case 1 — no filter:**

```
[12345.678] PROC_MONITOR: ============ process list (no filter) ============
[12345.678] PROC_MONITOR: PID     PPID    NAME            UID    PRIO STATE
[12345.678] PROC_MONITOR: 0       0       swapper/0       0      120  Running (R) [0]
[12345.678] PROC_MONITOR: 1       0       systemd         0      120  Sleeping (S) [1]
[12345.678] PROC_MONITOR: 2       0       kthreadd        0      120  Sleeping (S) [1]
...
[12345.679] PROC_MONITOR: 1243    1200    bash            1000   120  Sleeping (S) [1]
...
[12345.679] PROC_MONITOR: total processes found: 214
```

**Case 2 — `filter_state=1` (sleeping only):**

```
[12400.111] PROC_MONITOR: matched 201 of 214 processes
[12400.111] PROC_MONITOR: summary -> Running(R)=0 Sleeping(S)=201 DiskSleep(D)=0 Stopped(T)=0 Zombie(Z)=0 Other=0
```

**Case 5 — `filter_state=32` (zombies only) on an idle desktop:**

```
[12410.222] PROC_MONITOR: matched 0 of 214 processes
[12410.222] PROC_MONITOR: summary -> Running(R)=0 Sleeping(S)=0 ... Zombie(Z)=0 ...
```

The exact PIDs/count will differ on your machine; the point of the experiment
is to watch the **"matched X of Y"** line shrink as the filter narrows.

---

## 5. Experiment Observations

1. **Filter by state changes the set dramatically.** On a quiet VM most
   processes are `Sleeping (S)`; `filter_state=1` matches almost everything,
   while `filter_state=0` (Running) matches only a handful — usually just
   `swapper/0` (the idle threads) plus 1–2 threads that happened to be on a
   CPU at that instant.
2. **Zombies are rare on a healthy system.** `filter_state=32` normally prints
   0 lines. A zombie appears only if a child exited and the parent has not
   yet called `wait()` — one can be forced with a small C program that
   `fork()`s, the child `_exit()`s, and the parent sleeps without `wait()`.
   Then the zombie shows up in both `dmesg` and `ps`.
3. **Stopped processes (`T`, value 4) appear** when a foreground job is
   suspended with Ctrl-Z (SIGSTOP) before loading the module.
4. **Name filter** (`filter_name=bash`) returns only processes whose 15-char
   comm contains "bash" (bash, sshd? no — exact substring only; note comm is
   truncated, so long names like `kworker/0:1-events` are fine but e.g.
   `node` shows as `node`).
5. **Combined filters** are the intersection (AND) of both conditions.
6. **State values in brackets** (`[0]`, `[1]`, `[3]`…) confirm the bitmask
   nature: a value like `[3]` means the task has both the interruptible and
   uninterruptible bits — states can be transient during a context switch.
7. **The running set is a moving target** — each `insmod` snapshot differs
   slightly, proving the module captures a *point-in-time* view of the task list.
8. **Permissions:** the module runs in kernel space, so it can see PIDs/UIDs of
   *all* users' processes — something a normal user-space tool sees via `/proc`.
   Conversely, the whole system is at risk if the module code is buggy
   (a NULL dereference in the kernel = panic).

---

## 6. Result

A Linux kernel module that walks `init_task.tasks` via `for_each_process()`
while holding `tasklist_lock` logs every process's PID, PPID, name, UID,
priority and state using `pr_info()`. The modified module adds state-bitmask
and name-substring filters as module parameters; loading it with different
filters visibly narrows the logged set (e.g. from ~214 processes down to only
sleeping, running, zombie or name-matched ones), confirming the filtering
works as designed.

---

## 7. Common Errors & Fixes

| Symptom | Fix |
|---|---|
| `make: /lib/modules/<ver>/build: No such file or directory` | `sudo apt install linux-headers-$(uname -r)` (after any `apt upgrade`, reinstall headers) |
| `insmod: ERROR: could not insert module: Invalid module format` | Module built against a different kernel than the running one — rebuild after reboot/upgrade; or missing `MODULE_LICENSE("GPL")` |
| `insmod: ... Dependency or version magic mismatch` | Same as above — headers don't match `uname -r` |
| `rmmod: ERROR: Module is in use` | It isn't a module dependency; more likely a kernel bug/OOPS — reboot the VM |
| No `PROC_MONITOR` lines in dmesg | `dmesg | grep PROC_MONITOR` — check you grepped after `insmod`; also check the tail of `dmesg` for build/load errors |
| Build fails on kernel ≥ 6.0 with `state` errors | The module already guards this with a `LINUX_VERSION_CODE` check (`__state` vs `state`) |

---

## 8. Viva Questions

1. **What is `task_struct` and why is it called the "process descriptor"?**
   It is the kernel's complete description of one process/thread (identity,
   state, memory, scheduling, credentials, list links).
2. **Why must `tasklist_lock` be held while walking the task list?**
   Processes are created/destroyed concurrently; without the lock the list
   nodes change under us and the walk can dereference freed memory.
3. **Why is `state` a bitmask and how does that help filtering?**
   Multiple flags can be set at once (e.g. traced + stopped); a bitwise AND
   lets one filter expression match any combination.
4. **Why does `TASK_RUNNING` have value 0 and how do we match it?**
   "No flag bits set" means runnable; a `state & mask` test can't select it,
   so we compare `state == 0` exactly.
5. **What is a zombie process and why did the filter show none on my system?**
   A task that exited but whose parent hasn't `wait()`ed, so its `task_struct`
   (and exit status) is kept. Healthy systems reap children quickly.
6. **Where does `printk`/`pr_info` output go?**
   The kernel ring buffer, readable via `dmesg`/`journalctl -k`/`kern.log`.
7. **What does `get_task_comm` do differently from reading `task->comm`?**
   It safely copies the 16-byte name under the task's protection, avoiding
   races with `prctl(PR_SET_NAME)`.
8. **Why `MODULE_LICENSE("GPL")`?**
   The module uses GPL-only kernel symbols; declaring a proprietary license
   makes the kernel refuse to load it (taint check at load time).
9. **`insmod` vs `modprobe`?**
   `insmod` loads a specific `.ko` file; `modprobe` resolves dependencies from
   `/lib/modules` and `/etc/modprobe.d` and writes to `sysfs` parameters.
10. **What is the risk of running such code in kernel mode?**
    A single bad pointer dereference crashes the *entire* system (panic),
    unlike a user-space segfault; and the code runs with full privileges.
11. **What is `init_task` and where is the process list stored?**
    `init_task` is PID 0's `task_struct`, statically defined; its `tasks`
    member is the head of the circular doubly-linked list of all tasks.
12. **How did the output change between the two steps, and why?**
    Step 2's `matches_filter()` skips non-matching tasks before logging, so
    the dmesg block shrinks to only processes satisfying the state/name
    conditions; the summary line quantifies how many were filtered out.
