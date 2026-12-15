// SPDX-License-Identifier: GPL-2.0
/*
 * proc_monitor_basic.c  --  STEP 1 of Experiment 23
 * --------------------------------------------------
 * A minimal Linux kernel module that walks the kernel's global list
 * of processes and logs, for every process:
 *
 *     PID, PPID, process name (comm), UID, priority and process state
 *
 * Concepts demonstrated:
 *   - task_struct          (the kernel's process descriptor)
 *   - for_each_process()   (traversing init_task.tasks under RCU)
 *   - RCU read-side lock   (tasklist_lock is not exported to modules)
 *   - process states       (TASK_RUNNING / SLEEPING / ...)
 *   - kernel logging       (printk / pr_info -> dmesg, /var/log/kern.log)
 *
 * Build : make            (uses the Makefile in this folder)
 * Load  : sudo insmod proc_monitor_basic.ko
 * View  : sudo dmesg | grep PROC_MONITOR
 * Unload: sudo rmmod proc_monitor_basic
 */

#include <linux/init.h>       /* __init, __exit                       */
#include <linux/module.h>     /* MODULE_LICENSE, module_init/exit     */
#include <linux/kernel.h>     /* pr_info(), printk()                  */
#include <linux/sched.h>      /* task_struct, for_each_process, state */
#include <linux/sched/signal.h>
#include <linux/rcupdate.h>   /* rcu_read_lock / rcu_read_unlock        */
#include <linux/cred.h>       /* task_uid()                           */
#include <linux/pid.h>        /* task_pid_vnr()                       */
#include <linux/version.h>

/* ------------------------------------------------------------------ */
/*  Helper: convert the numeric state in task_struct to a readable     */
/*  string, following the letters used by ps(1) / top(1).               */
/* ------------------------------------------------------------------ */
static const char *state_to_string(long state)
{
    if (state == TASK_RUNNING)            return "Running (R)";
    if (state & TASK_IDLE)                return "Idle (I)";
    if (state & EXIT_ZOMBIE)              return "Zombie (Z)";
    if (state & TASK_DEAD)                return "Dead (X)";
    if (state & __TASK_TRACED)            return "Traced (t)";
    if (state & __TASK_STOPPED)           return "Stopped (T)";
    if (state & TASK_UNINTERRUPTIBLE)     return "DiskSleep (D)";
    if (state & TASK_INTERRUPTIBLE)       return "Sleeping (S)";
    if (state & TASK_PARKED)              return "Parked (P)";
    return "Unknown (?)";
}

/* task->state was renamed to task->__state in newer kernels (6.x). */
#if LINUX_VERSION_CODE >= KERNEL_VERSION(6, 0, 0)
#define TASK_STATE(p) READ_ONCE((p)->__state)
#else
#define TASK_STATE(p) READ_ONCE((p)->state)
#endif

/* ------------------------------------------------------------------ */
/*  Module init: called by `insmod`.                                   */
/* ------------------------------------------------------------------ */
static int __init proc_monitor_init(void)
{
    struct task_struct *task;
    char comm[TASK_COMM_LEN];   /* 16 bytes: comm is truncated to 15 chars */
    int total = 0;

    pr_info("PROC_MONITOR: ============ process list (no filter) ============\n");
    pr_info("PROC_MONITOR: %-7s %-7s %-15s %-6s %-4s %s\n",
            "PID", "PPID", "NAME", "UID", "PRIO", "STATE");

    /*
     * for_each_process() walks init_task.tasks, the circular list
     * linking every process through task_struct->tasks.  tasklist_lock
     * is NOT exported to modules on modern kernels, so traverse under
     * RCU (the task list is RCU-protected); sleeping is forbidden here.
     */
    rcu_read_lock();
    for_each_process(task) {
        long state = TASK_STATE(task);
        pid_t ppid = task_ppid_nr(task);    /* RCU-safe parent PID */

        get_task_comm(comm, task);          /* safe copy of task->comm */
        total++;

        pr_info("PROC_MONITOR: %-7d %-7d %-15s %-6u %-4d %s [%ld]\n",
                task->pid,                                   /* PID      */
                ppid,                                        /* PPID     */
                comm,                                        /* name     */
                from_kuid(&init_user_ns, task_uid(task)),    /* UID      */
                task->prio,                                  /* priority */
                state_to_string(state),
                state);                                      /* raw state */
    }
    rcu_read_unlock();

    pr_info("PROC_MONITOR: total processes found: %d\n", total);
    pr_info("PROC_MONITOR: ============ end of list ============\n");
    return 0;   /* success */
}

/* ------------------------------------------------------------------ */
/*  Module exit: called by `rmmod`.                                    */
/* ------------------------------------------------------------------ */
static void __exit proc_monitor_exit(void)
{
    pr_info("PROC_MONITOR: module unloaded\n");
}

module_init(proc_monitor_init);
module_exit(proc_monitor_exit);

MODULE_LICENSE("GPL");
MODULE_AUTHOR("OS Lab - Experiment 23");
MODULE_DESCRIPTION("Logs PID, name and state of all processes (task_struct walk)");
MODULE_VERSION("1.0");
