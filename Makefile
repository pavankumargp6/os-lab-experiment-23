# Makefile -- out-of-tree kernel module build (Experiment 23)
#
#   make            build both .ko modules against the running kernel
#   make clean      remove build artefacts
#   make load       insmod the filterable module (override ARGS=...)
#   make load-basic insmod the basic module
#   make unload     rmmod both modules
#   make log        show the last PROC_MONITOR lines from dmesg

obj-m += proc_monitor_basic.o
obj-m += proc_monitor.o

KDIR  ?= /lib/modules/$(shell uname -r)/build
PWD   := $(shell pwd)
ARGS  ?= filter_state=1

all:
	$(MAKE) -C $(KDIR) M=$(PWD) modules

clean:
	$(MAKE) -C $(KDIR) M=$(PWD) clean

load:
	sudo insmod proc_monitor.ko $(ARGS)

load-basic:
	sudo insmod proc_monitor_basic.ko

unload:
	-sudo rmmod proc_monitor 2>/dev/null
	-sudo rmmod proc_monitor_basic 2>/dev/null

log:
	sudo dmesg | grep PROC_MONITOR | tail -n 50

re: clean all
