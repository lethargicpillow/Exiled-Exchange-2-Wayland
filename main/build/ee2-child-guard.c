#define _GNU_SOURCE
#include <errno.h>
#include <limits.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/prctl.h>
#include <unistd.h>
int main(int argc, char **argv) {
    if (argc < 3) return 64;
    char *end;
    errno = 0;
    long expected = strtol(argv[1], &end, 10);
    if (errno || *end || expected <= 1 || expected > INT_MAX) return 64;
    if (prctl(PR_SET_PDEATHSIG, SIGTERM) != 0) { perror("prctl"); return 71; }
    if (getppid() != (pid_t)expected) return 75;
    execv(argv[2], &argv[2]);
    perror("execv");
    return 71;
}
