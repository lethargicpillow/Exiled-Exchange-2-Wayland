"""Linux process death control, without uinput or KWin."""
import os, sys, subprocess, time, signal
guard = os.path.abspath(sys.argv[1])
# Wrong parent must fail before exec.
assert subprocess.run([guard, "1", "/bin/true"]).returncode != 0
# Parent launches guarded sleep and reports PID; SIGKILL parent.
script = "import os,sys,subprocess,time; p=subprocess.Popen([sys.argv[1],str(os.getpid()),'/bin/sleep','30']); print(p.pid,flush=True); time.sleep(30)"
parent = subprocess.Popen([sys.executable,"-c",script,guard],stdout=subprocess.PIPE,text=True)
child = int(parent.stdout.readline())
def state(pid):
    try:
        return open(f"/proc/{pid}/stat").read().split(") ",1)[1][0]
    except FileNotFoundError:
        return None
try:
    deadline = time.monotonic()+2
    while time.monotonic()<deadline:
        try:
            if os.readlink(f"/proc/{child}/exe").endswith("/sleep"): break
        except FileNotFoundError: pass
        time.sleep(.01)
    else: raise AssertionError("guard did not exec sleep")
    parent.kill(); parent.wait()
    deadline = time.monotonic()+2
    while time.monotonic()<deadline:
        if state(child) in (None,"Z"): break
        time.sleep(.02)
    else: raise AssertionError("child survived parent death")
    print("PASS parent-death guard")
finally:
    if parent.poll() is None: parent.kill(); parent.wait()
    if state(child) not in (None,"Z"): os.kill(child,signal.SIGKILL)
