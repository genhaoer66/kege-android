"""Run a non-disclosing privacy/secret scan over the current repository tree.

The scan intentionally prints only categories and relative paths, never matched
values. It is a current-tree check; Git history availability is reported separately,
but historical contents are not scanned by this script.
"""
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
EXCLUDED_DIRS = {
    ".git", ".handoff", ".session", ".claude", "logs",
    "build", "dist", "node_modules", ".venv", "__pycache__",
}
EXCLUDED_PREFIXES = ("samples/private/",)
TEXT_EXTENSIONS = {
    ".c", ".cc", ".cpp", ".css", ".html", ".java", ".js", ".json", ".md", ".py",
    ".sh", ".svg", ".txt", ".xml", ".xsd", ".yml", ".yaml",
}
PATTERNS = (
    ("private-key marker", re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
    ("email address", re.compile(rb"(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b")),
    ("mobile phone candidate", re.compile(rb"(?<!\d)1[3-9]\d{9}(?!\d)")),
    # The planned student-number shape is twelve digits beginning with 20xx.
    # Do not print the candidate; only report the file/category.
    ("student-number candidate", re.compile(rb"(?<!\d)20\d{10}(?!\d)")),
    ("common API-token prefix", re.compile(rb"\b(?:sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b")),
    ("IPv4 candidate", re.compile(rb"(?<![0-9])(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])(?:\.(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}(?![0-9])")),
    ("JWT candidate", re.compile(rb"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")),
    ("bearer-token candidate", re.compile(rb"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{20,}")),
    ("URL credential candidate", re.compile(rb"(?i)https?://[^/\s:@]+:[^/@\s]+@")),
    ("credential assignment candidate", re.compile(rb"(?i)(?:password|passwd|pwd|api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*['\"]([^'\"\r\n]{10,})['\"]")),
)



SAFE_LOCAL_IPS = {b"127.0.0.1", b"10.0.2.2", b"0.0.0.0"}
FIXTURE_VALUE_PREFIXES = (b"fixture-", b"mock-", b"demo-", b"test-", b"example", b"replace-me", b"changeme")

def has_live_candidate(category, pattern, data):
    for match in pattern.finditer(data):
        value = match.group(1) if category == "credential assignment candidate" else match.group(0)
        if category == "IPv4 candidate":
            prefix = data[max(0, match.start() - 80):match.start()].lower()
            if value in SAFE_LOCAL_IPS or b"user-agent" in prefix or b"chrome/" in prefix or b"safari/" in prefix:
                continue
        if category == "credential assignment candidate" and value.lower().startswith(FIXTURE_VALUE_PREFIXES):
            continue
        return True
    return False

def is_excluded(path):
    relative = path.relative_to(ROOT)
    parts = set(relative.parts)
    if parts & EXCLUDED_DIRS or relative.parts[0] == "data":
        return True
    if path.name == ".env" or path.name.startswith(".env."):
        return True
    if path.suffix.lower() in {".jks", ".keystore", ".p12", ".pfx"}:
        return True
    if relative.parent == Path("tasks") and path.suffix.lower() == ".out":
        return True
    normalized = str(relative).replace("\\", "/")
    return normalized.startswith(EXCLUDED_PREFIXES)


def is_text_candidate(path, data):
    if path.suffix.lower() in TEXT_EXTENSIONS:
        return True
    return b"\0" not in data[:4096]


def current_tree_scan():
    findings = []
    scanned = 0
    for path in ROOT.rglob("*"):
        if is_excluded(path) or path.is_symlink() or not path.is_file():
            continue
        try:
            data = path.read_bytes()
        except OSError:
            continue
        if not is_text_candidate(path, data):
            continue
        scanned += 1
        for category, pattern in PATTERNS:
            if has_live_candidate(category, pattern, data):
                findings.append((category, str(path.relative_to(ROOT))))
    return scanned, findings


def git_history_status():
    try:
        count = subprocess.check_output(
            ["git", "rev-list", "--all", "--count"],
            cwd=ROOT,
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        return "unavailable"
    return count or "0"


def main():
    scanned, findings = current_tree_scan()
    print("Scanned text-like current-tree files: {}".format(scanned))
    if findings:
        for category, path in findings:
            # Never print matched data; the path/category is sufficient to investigate.
            print("FAIL {}: {}".format(category, path))
        return 1
    print("PASS no email, phone, student-number, IPv4, private-key, JWT, bearer-token, URL-credential, or high-confidence secret-assignment candidates")
    history = git_history_status()
    if history == "unavailable":
        print("WARN Git history is unavailable; run an independent history audit before release")
    elif history == "0":
        print("WARN Git history scan unavailable: repository has no commits")
    else:
        print("NOTE Git history commits available: {}; historical contents were not scanned; see scripts/check_git_privacy.py".format(history))
    return 0


if __name__ == "__main__":
    sys.exit(main())
