"""Linux-only offline stop-path verification. No sockets or production access.

Run in a local container with --network none. Exercises a harmless Python sleeper,
not k6. This does not certify live monitoring or authorize a live load test.
"""
import ctypes
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time

from safety_policy import SafetyPolicy


def parent_death_guard():
    parent = os.getppid()
    if ctypes.CDLL(None, use_errno=True).prctl(1, signal.SIGKILL, 0, 0, 0) != 0:
        raise RuntimeError('parent-death protection unavailable')
    if os.getppid() != parent:
        os.kill(os.getpid(), signal.SIGKILL)


def spawn_sleeper():
    return subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'],
                            start_new_session=True, preexec_fn=parent_death_guard)


def stop_child(child):
    if child.poll() is None:
        os.killpg(child.pid, signal.SIGTERM)
        try:
            child.wait(timeout=0.5)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait(timeout=0.5)


def telemetry():
    return dict(cpu_percent=1, available_bytes=2 * 1024 ** 3,
                iowait_percent=0, load1=0.1, swap_in_pages=0,
                swap_out_pages=0, pg_used_fraction=0.1,
                maria_used_fraction=0.1, target_5xx=0, target_timeouts=0,
                db_exhaustion=False, unrelated_unhealthy=False,
                monitoring_valid=True)


def process_alive(pid):
    stat = Path(f'/proc/{pid}/stat')
    if not stat.exists():
        return False
    return stat.read_text().split()[2] != 'Z'


def main():
    assert sys.platform == 'linux', 'Run only in an isolated local Linux container'
    results = []
    unrelated = spawn_sleeper()
    try:
        for case in ['memory', 'monitor-loss', '5xx', 'stale']:
            child = spawn_sleeper()
            try:
                p = SafetyPolicy(); s = telemetry(); p.check(0, s)
                now = 2
                if case == 'memory': s['available_bytes'] = 100
                elif case == 'monitor-loss': s['monitoring_valid'] = False
                elif case == '5xx': s['target_5xx'] = 1
                else: now = 6
                reason = p.check(now, s)
                assert reason is not None
                started = time.monotonic(); stop_child(child)
                assert child.poll() is not None
                assert unrelated.poll() is None
                results.append(dict(case=case, stopped=True,
                                    elapsed_ms=round((time.monotonic()-started)*1000, 2)))
            finally:
                stop_child(child)
        child = spawn_sleeper()
        started = time.monotonic()
        try:
            # Demonstrate an independent local deadline, not a production threshold.
            deadline = started + 0.2
            while time.monotonic() < deadline:
                time.sleep(0.02)
            stop_child(child)
            assert child.poll() is not None and unrelated.poll() is None
            results.append(dict(case='hard-deadline', stopped=True))
        finally:
            stop_child(child)
        with tempfile.TemporaryDirectory() as tmp:
            pidfile = Path(tmp)/'child.pid'
            launcher = ('import sys,time; from pathlib import Path; '
                        'from verify_local_stop import spawn_sleeper; '
                        'p=spawn_sleeper(); Path(sys.argv[1]).write_text(str(p.pid)); '
                        'time.sleep(60)')
            parent = subprocess.Popen([sys.executable, '-c', launcher, str(pidfile)])
            try:
                deadline = time.monotonic()+3
                while not pidfile.exists() and time.monotonic() < deadline:
                    time.sleep(0.02)
                assert pidfile.exists()
                pid = int(pidfile.read_text())
                parent.kill(); parent.wait(timeout=1)
                deadline = time.monotonic()+1
                while process_alive(pid) and time.monotonic() < deadline:
                    time.sleep(0.02)
                assert not process_alive(pid), 'orphan survived parent death'
                assert unrelated.poll() is None
                results.append(dict(case='supervisor-death', stopped=True))
            finally:
                if parent.poll() is None:
                    parent.kill(); parent.wait(timeout=1)
    finally:
        stop_child(unrelated)
    print(json.dumps({'environment':'local Linux container, network disabled',
                      'traffic_generated':0, 'cases':results,
                      'limitation':'Dummy processes only. Production telemetry adapter, k6 integration, protected-site health and real cut-off remain unverified.'}, indent=2))


if __name__ == '__main__':
    main()
