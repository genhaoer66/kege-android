"""Non-disclosing, offline privacy scan of objects reachable from local Git refs."""
import argparse
from collections import Counter
import os
import re
import subprocess
import sys
import tempfile

from check_privacy import ROOT, PATTERNS, has_live_candidate

MAX_OBJECT_BYTES = 8 * 1024 * 1024
OID = re.compile(rb"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")
GIT = ["git", "--no-replace-objects"]
ENV = dict(os.environ, GIT_NO_LAZY_FETCH="1", GIT_TERMINAL_PROMPT="0", GIT_ALLOW_PROTOCOL="")


def git(*args, **kwargs):
    return subprocess.run(GIT + list(args), cwd=ROOT, env=ENV, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, check=True, **kwargs).stdout


def objects(ids):
    # A file containing only object IDs avoids a producer/consumer pipe deadlock.
    with tempfile.TemporaryFile() as request:
        request.write(b"\n".join(ids) + b"\n")
        request.seek(0)
        with subprocess.Popen(GIT + ["cat-file", "--batch"], cwd=ROOT, env=ENV, stdin=request,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as batch:
            try:
                for oid in ids:
                    fields = batch.stdout.readline().split()
                    if len(fields) != 3 or fields[0] != oid or not fields[2].isdigit():
                        raise ValueError("invalid or missing Git object")
                    size = int(fields[2])
                    if size > MAX_OBJECT_BYTES:
                        raise ValueError("object exceeds scan limit")
                    body = batch.stdout.read(size)
                    if len(body) != size or batch.stdout.read(1) != b"\n":
                        raise ValueError("truncated Git object")
                    yield fields[1], body
                if batch.wait() != 0:
                    raise ValueError("Git batch failed")
            finally:
                if batch.poll() is None:
                    batch.kill()


def tree_entries(data, oid_bytes):
    while data:
        header, delimiter, tail = data.partition(b"\0")
        mode, space, name = header.partition(b" ")
        if not delimiter or not space or not name or len(tail) < oid_bytes:
            raise ValueError("invalid Git tree")
        yield mode, name
        data = tail[oid_bytes:]


def protected(mode, name):
    name = name.lower()
    if mode == b"160000":  # A submodule is not part of this repository's objects.
        return True
    if mode == b"40000":
        return name in {b"private", b".kege-secrets", b".session", b"logs"}
    return (name == b".env" or name.startswith(b".env.") or
            name.endswith((b".jks", b".keystore", b".p12", b".pfx")))


def audit(include_identities=False):
    if git("rev-parse", "--is-shallow-repository").strip() != b"false":
        raise ValueError("history is shallow")
    ids = sorted(set(git("rev-list", "--objects", "--all", "--no-object-names").splitlines()))
    if not ids or not all(OID.fullmatch(oid) for oid in ids):
        raise ValueError("empty or invalid Git history")
    metadata = git("cat-file", "--batch-check", input=b"\n".join(ids) + b"\n").splitlines()
    if len(metadata) != len(ids):
        raise ValueError("incomplete Git metadata")
    groups = {kind: [] for kind in (b"tree", b"blob", b"commit", b"tag")}
    for oid, line in zip(ids, metadata):
        fields = line.split()
        if len(fields) != 3 or fields[0] != oid or fields[1] not in groups:
            raise ValueError("unexpected Git metadata")
        groups[fields[1]].append(oid)

    findings = Counter()
    binary = 0

    def scan(data, scope):
        for category, pattern in PATTERNS:
            if has_live_candidate(category, pattern, data):
                findings[scope, category] += 1

    # Inspect filenames before requesting any blobs. Do not open protected material.
    if groups[b"tree"]:
        for _, data in objects(groups[b"tree"]):
            for mode, name in tree_entries(data, len(ids[0]) // 2):
                if protected(mode, name):
                    raise ValueError("protected path or external submodule in history")
                scan(name, "tree entry")
    for kind in (b"blob", b"commit", b"tag"):
        if not groups[kind]:
            continue
        for _, data in objects(groups[kind]):
            if kind == b"blob":
                if b"\0" in data:
                    binary += 1
                    continue
                scan(data, "text blob")
            else:
                headers, _, message = data.partition(b"\n\n")
                scan(message, "commit or tag message")
                if include_identities:
                    # Only actual header lines, not signature continuation text.
                    for line in headers.split(b"\n"):
                        if line.startswith((b"author ", b"committer ", b"tagger ")):
                            scan(line, "Git identity header")
    return groups, binary, findings


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--include-identities", action="store_true",
                        help="include author, committer and tagger headers; print counts only")
    args = parser.parse_args(argv)
    try:
        groups, binary, findings = audit(include_identities=args.include_identities)
    except (OSError, ValueError, subprocess.SubprocessError):
        print("INCOMPLETE Git audit: history unavailable, invalid, oversized, or contains a protected path")
        return 2
    print("Git audit: {} commits, {} tags, {} trees, {} text blobs; {} binary blobs skipped".format(
        len(groups[b"commit"]), len(groups[b"tag"]), len(groups[b"tree"]),
        len(groups[b"blob"]) - binary, binary))
    for (scope, category), count in sorted(findings.items()):
        print("REVIEW {} / {}: {}".format(scope, category, count))
    if args.include_identities:
        print("Git identity headers included in pattern checks (no identity values displayed).")
    else:
        print("Git identity headers excluded; use --include-identities to count pattern candidates.")
    print("Scope excludes reflogs, other clones, and unpatterned names.")
    return int(bool(findings) or binary > 0)


if __name__ == "__main__":
    sys.exit(main())
