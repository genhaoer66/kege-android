"""Run the Python and JavaScript offline checks from a single entry point."""
from pathlib import Path
import os
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]


def main():
    environment = dict(os.environ, PYTHON=sys.executable)
    commands = (
        [sys.executable, "scripts/generate_golden.py", "--check"],
        [sys.executable, "scripts/check_periods.py"],
        [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"],
        ["node", "--check", "web/app.js"],
        ["node", "--check", "web/data/periods.js"],
        ["node", "--check", "web/data/timetable.js"],
        ["node", "--test", "tests/timetable.test.js", "tests/crypto.test.js", "tests/session.test.js", "tests/api.test.js", "tests/api_frontend_contract.test.js", "tests/bridge.test.js", "tests/runtime.test.js", "tests/android_store.test.js", "tests/session_restore.test.js", "tests/periods.test.js", "tests/timetable_data.test.js", "proto/aes_vectors.test.js"],
    )
    for command in commands:
        print("+ " + subprocess.list2cmdline(command), flush=True)
        subprocess.run(command, cwd=str(ROOT), env=environment, check=True)


if __name__ == "__main__":
    main()


