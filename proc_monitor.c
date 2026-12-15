// SPDX-License-Identifier: GPL-2.0
/*
 * proc_monitor.c  --  STEP 2 of Experiment 23 (filterable version)
 * ---------------------------------------------------------------
 * Same process walk as proc_monitor_basic.c, plus *filtering* by
 * process state and/or by process name, supplied as module
 * parameters at load time -- no recompilation needed to change
 * the filter.  This is the "experiment" part: load it with
 * different filters and observe how the output changes.
 *
 * MODULE PARAMETERS
 *   filter_state  (int,  default -1 = show ALL)
 *       -1              -> no state filtering
 *        0              -> TASK_RUNNING  only   (note: 0 is special)
 *        1              -> TASK_INTERRUPTIBLE    (Sleeping,   S)
 *        2              -> TASK_UNINTERRUPTIBLE  (Disk Sleep, D)
 *        4              -> __TASK_STOPPED        (Stopped,    T)
 *       32              -> EXIT_ZOMBIE           (Zombie,     Z)
 *       64              -> TASK_DEAD             (Dead,       X)
 *     State is a bitmask, so combinations work too, e.g.
 *     filter_state=3 matches Sleeping OR DiskSleep tasks.
 *
 *   filter_name   (charp, default NULL = match any name)
 *       Substring matched against the process name (comm),
 *       e.g. filter_name=bash  or  filter_name=systemd
 *
 * EXAMPLES
 *   sudo insmod proc_monitor.ko                        # all processes
 *   sudo insmod proc_monitor.ko filter_state=1         # only Sleeping (S)
 *   sudo insmod proc_monitor.ko filter_state=0         # only Running  (R)
 *   sudo insmod proc_monitor.ko filter_state=32        # only Zombies  (Z)
 *   sudo insmod proc_monitor.ko filter_name=systemd    # only systemd*
 *   sudo insmod proc_monitor.ko filter_state=1 filter_name=bash
 *
 * VIEW / UNLOAD
 *   sudo dmesg | grep PROC_MONITOR
 *   sudo rmmod proc_monitor
 *
 * Note the matching logic in matches_filter() below -- that is
 * exactly the few lines you would insert into proc_monitor_basic.c
 * to get the classic "hard-coded filter" version of this experiment:
 *
 *     #define FILTER_STATE TASK_INTERRUPTIBLE
 *     if ((TASK_STATE(task) & FILTER_STATE) == 0)
 *         continue;            // skip non-matching processes
 */

#include <linux/init.h>
#include <linux/module.h>
#include <linux/moduleparam.h>
#include <linux/kernel.h>
#include <linux/sched.h>
#include <linux/sched/signal.h>
#include <linux/rcupdate.h>
#include <linux/cred.h>
#include <linux/pid.h>
#include <linux/version.h>
#include <linux/string.h>

MODULE_LICENSE("GPL");
MODULE_AUTHOR("OS Lab - Experiment 23");
MODULE_DESCRIPTION("Process monitor with state/name filtering (module parameters)");
MODULE_VERSION("2.0");

/* ---- module parameters (readable at /sys/module/proc_monitor/parameters/) ---- */
static int filter_state = -1;          /* -1 = all states */
module_param(filter_state, int, 0444);
MODULE_PARM_DESC(filter_state,
    "-1=all, 0=Running(R), 1=Sleeping(S), 2=DiskSleep(D), 4=Stopped(T), 32=Zombie(Z), 64=Dead(X)");

static char *filter_name;              /* NULL = any name */
module_param(filter_name, charp, 0444);
MODULE_PARM_DESC(filter_name, "Only log processes whose name contains this substring");

/* task->state was renamed to task->__state in newer kernels (6.x). */
#if LINUX_VERSION_CODE >= KERNEL_VERSION(6, 0, 0)
#define TASK_STATE(p) READ_ONCE((p)->__state)
#else
#define TASK_STATE(p) READ_ONCE((p)->state)
#endif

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

/*
 * Decide whether a task passes the filters.
 * State test: 0 (TASK_RUNNING) matches only state==0 exactly,
 * because a plain (state & 0) test would match *everything*.
 * Any other value tests the bit(s) required in the mask.
 */
static bool matches_filter(long state, const char *comm)
{
    if (filter_state == 0) {
        if (state != 0)
            return false;
    } else if (filter_state > 0) {
        if ((state & filter_state) != filter_state)
            return false;
    }
    if (filter_name && !strstr(comm, filter_name))
        return false;
    return true;
}

static int __init proc_monitor_init(void)
{
    struct task_struct *task;
    char comm[TASK_COMM_LEN];
    int total = 0, matched = 0;
    int n_run = 0, n_sleep = 0, n_disk = 0, n_stop = 0, n_zombie = 0, n_other = 0;

    pr_info("PROC_MONITOR: ======== process list (filter_state=%d, filter_name=%s) ========\n",
            filter_state, filter_name ? filter_name : "(any)");
    pr_info("PROC_MONITOR: %-7s %-7s %-15s %-6s %-4s %s\n",
            "PID", "PPID", "NAME", "UID", "PRIO", "STATE");

    rcu_read_lock();                          /* protect init_task.tasks */
    for_each_process(task) {
        long state = TASK_STATE(task);
        pid_t ppid = task_ppid_nr(task);      /* RCU-safe parent PID */

        get_task_comm(comm, task);
        total++;

        /* ---- THE FILTER (Step 2 of the experiment) ---- */
        if (!matches_filter(state, comm))
            continue;

        matched++;
        if (state == TASK_RUNNING)            n_run++;
        else if (state & EXIT_ZOMBIE)         n_zombie++;
        else if (state & __TASK_STOPPED)      n_stop++;
        else if (state & TASK_UNINTERRUPTIBLE) n_disk++;
        else if (state & TASK_INTERRUPTIBLE)  n_sleep++;
        else                                  n_other++;

        pr_info("PROC_MONITOR: %-7d %-7d %-15s %-6u %-4d %s [%ld]\n",
                task->pid, ppid, comm,
                from_kuid(&init_user_ns, task_uid(task)),
                task->prio, state_to_string(state), state);
    }
    rcu_read_unlock();

    pr_info("PROC_MONITOR: matched %d of %d processes\n", matched, total);
    pr_info("PROC_MONITOR: summary -> Running(R)=%d Sleeping(S)=%d DiskSleep(D)=%d "
            "Stopped(T)=%d Zombie(Z)=%d Other=%d\n",
            n_run, n_sleep, n_disk, n_stop, n_zombie, n_other);
    pr_info("PROC_MONITOR: ======== end of list ========\n");
    return 0;
}

static void __exit proc_monitor_exit(void)
{
    pr_info("PROC_MONITOR: module unloaded\n");
}

module_init(proc_monitor_init);
module_exit(proc_monitor_exit);
