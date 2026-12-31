"""Starts a program in a terminal of its own and types into it: typist.py <seconds before> <text> <seconds after> <program> [args]."""
import os
import pty
import select
import signal
import sys
import time

before, text, after, *command = sys.argv[1:]
pid, terminal = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
seen = b""


def wait(seconds):
    """Reads what the program shows for some seconds."""
    global seen
    end = time.time() + seconds
    while time.time() < end:
        if select.select([terminal], [], [], 0.2)[0]:
            try:
                seen += os.read(terminal, 65536)
            except OSError:
                return


wait(float(before))
os.write(terminal, text.encode())
wait(1.5)
os.write(terminal, b"\r")
wait(1)
os.write(terminal, b"\r")
wait(float(after))
os.kill(pid, signal.SIGKILL)
sys.stdout.buffer.write(seen)
