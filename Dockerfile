# Dockerfile -- Experiment 23 (kernel module for process monitoring)
# ---------------------------------------------------------------
# Only works when Docker runs on a *Linux* host: the privileged
# container loads the module into the HOST kernel and builds it
# against the headers mounted from the host (/lib/modules).
#
# Does NOT work on Docker Desktop for Windows/WSL2 (custom WSL2
# kernel, no matching headers -> "Invalid module format").
#
# Build & run:
#   docker build -t osmod-builder .
#   sudo docker run --rm --privileged \
#        -v "$(pwd)":/work \
#        -v /lib/modules:/lib/modules:ro \
#        osmod-builder bash -lc "cd /work && ./run_experiment.sh" \
#        2>&1 | tee experiment_output.txt

FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
        build-essential \
        make \
        grep \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /work
