"""Compare the read-only repositories with the recorded handoff baseline."""
from pathlib import Path
import subprocess


BASELINES = (
    (Path(r"D:\My class"), "1e6f890e445ec0f7d8e69d5c6adf765fadfd06a3", "?? opensource-plan/\n"),
    (Path(r"D:\My class APP\hangyuantong"), "2c3b7b196e88e01fb2468f63fa07ed16a63f0e83", ""),
)


def git(root, *args):
    return subprocess.check_output(
        ["git", "--no-optional-locks", "-C", str(root), *args], encoding="utf-8"
    )


def main():
    for root, expected_head, expected_status in BASELINES:
        actual_head = git(root, "rev-parse", "HEAD").strip()
        actual_status = git(root, "status", "--porcelain=v1", "--untracked-files=normal")
        if actual_head != expected_head or actual_status != expected_status:
            raise SystemExit("Baseline changed: " + root.name)
        print("Baseline matches: {} {}".format(root.name, actual_head[:7]))


if __name__ == "__main__":
    main()
