# Experiment 23 — Kernel Module for Process Monitoring

**Course:** Operating Systems Lab
**Problem:** Develop a Linux kernel module that identifies and logs information about currently running processes (PID, name, state). *Experiment:* modify the module to filter processes by state/other properties and observe how the output changes.

## 1. The Big Picture
You’re writing a Linux kernel module — a piece of code that loads into the operating system kernel at runtime. Unlike a normal program that runs in user space and asks the kernel for information (like reading /proc), this code runs inside the kernel and reads the kernel’s own internal data directly.

Your job: make the kernel identify and log every running process (PID, name, state), then modify it so you can filter — for example, “show me only sleeping processes” or “show me only processes named bash.”

## 2. The Requirement (from your handout)

| Part | What to do |
|---|---|
| Problem Statement | Develop a Linux kernel module that logs info about currently running processes: process name, process state, PID, etc. |
| Experiment | Modify the module to filter processes by state or other properties, and observe how the output changes. |
| Concepts | task_struct, Process states, Kernel data structures, Kernel logging |

## 3. What the Code Contains
You now have two modules in `23-kernel-module-process-monitor/`:

| File | Role |
|---|---|
| `proc_monitor_basic.c` | Step 1: logs every process on the system |
| `proc_monitor.c` | Step 2: same thing, but with filters you can change at load time (no recompilation) |

Both are built with the `Makefile`, loaded with `insmod`, viewed with `dmesg`, and removed with `rmmod`.

## 4. Core Concepts Explained Simply

### A. task_struct — the “ID card” of every process
Inside the Linux kernel, every single process (and thread) is represented by a C structure called `task_struct`. Think of it as that process’s ID card. It contains:
* PID — process ID
* Name (comm) — e.g. systemd, bash, firefox
* State — what the process is doing right now
* PPID — parent process ID
* UID — which user owns it
* Priority — scheduling priority

### B. Process states — the bitmask
A process is always in one of several states. In `ps`/`top` you see them as letters:

| Letter | State | What it means |
|---|---|---|
| R | Running | On the CPU or waiting to run |
| S | Sleeping | Waiting for an event (keyboard, network, timer) |
| D | Disk Sleep | Waiting on disk I/O (can’t be interrupted) |
| T | Stopped | Paused (Ctrl-Z) or being debugged |
| Z | Zombie | Finished but parent hasn’t collected it yet |

Internally the kernel stores this as a bitmask.

### C. Walking the process list (for_each_process)
All `task_struct` objects are linked together in one big circular list headed by `init_task` (PID 0). The kernel gives us a macro:
`for_each_process(task)`
It visits every process one by one. On modern kernels the task list is RCU-protected (the older `tasklist_lock` is not exported to loadable modules), so the module wraps the walk in `rcu_read_lock()` / `rcu_read_unlock()` so a process cannot be freed mid-walk.

### D. Kernel logging → dmesg
A kernel module has no `printf` to a terminal. It uses `pr_info()` / `printk()`, which writes to the kernel ring buffer. You read it from user space with `dmesg`.

## 5. Step-by-Step: What Happens When You Run It

### Step 1 — Basic module (no filter)
1. `make` compiles `proc_monitor_basic.c` into `proc_monitor_basic.ko`.
2. `sudo insmod proc_monitor_basic.ko` loads it.
3. Your function walks all tasks, printing one line per process.
4. `sudo rmmod proc_monitor_basic` unloads it.

### Step 2 — The experiment (filtering)
The second module (`proc_monitor.c`) accepts module parameters at load time:
```bash
sudo insmod proc_monitor.ko filter_state=1          # only Sleeping (S)
sudo insmod proc_monitor.ko filter_state=0          # only Running  (R)
sudo insmod proc_monitor.ko filter_state=32         # only Zombies  (Z)
sudo insmod proc_monitor.ko filter_name=systemd     # only names containing "systemd"
```

## 6. Why the Output Changes
| Filter | What you’ll see |
|---|---|
| None (-1) | Everything — ~200+ lines |
| filter_state=1 (Sleeping) | Almost everything — most processes are waiting on I/O |
| filter_state=0 (Running) | Just a few — usually the idle threads plus 1–2 active ones |
| filter_state=32 (Zombie) | Usually zero on a healthy system; only appears if a child exited but parent hasn’t wait()ed |
| filter_name=systemd | Only processes whose name contains “systemd” |

## 7. Practical Constraint: You Need a Linux Kernel
Kernel modules cannot be compiled or loaded natively on Windows. You need one of:
* An Ubuntu VM (VirtualBox/VMware) — the standard lab setup
* A real Linux machine
* WSL2 on Windows — it runs a real Linux kernel; if matching headers are not packaged, build the kernel source once (see the README)

Install headers once:
`sudo apt install linux-headers-$(uname -r) build-essential`

Then:
`make`
`sudo insmod proc_monitor.ko filter_state=1`
`sudo dmesg | grep PROC_MONITOR`
`sudo rmmod proc_monitor`

## 8. Quick Viva Summary
| Question | Short Answer |
|---|---|
| What is task_struct? | The kernel’s process descriptor — holds PID, name, state, parent, credentials, etc. |
| Why `rcu_read_lock()` instead of `tasklist_lock`? | `tasklist_lock` is not exported to modules on modern kernels; RCU keeps each `task_struct` alive during the `for_each_process()` walk. |
| Why is state a bitmask? | Multiple flags can be set at once; bitwise AND lets one filter match combinations. |
| Where does pr_info go? | Kernel ring buffer — read with dmesg. |
| What’s the risk of kernel code? | A bug panics the whole machine, not just your program. |
