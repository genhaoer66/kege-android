"""Read-only snapshot route; never imports the fetcher or school authentication."""
import hashlib
import hmac
import json
import os
import re
from datetime import date, datetime
from pathlib import Path

TARGET = Path(__file__).resolve().parent / "data" / "exams.json"


def verify_bearer(secret, authorization, *, today=None):
    if not secret or not authorization or not authorization.lower().startswith("bearer "):
        return False
    token = authorization[7:].strip()
    match = re.fullmatch(r"([0-9]{4}-[0-9]{2}-[0-9]{2})\.([a-f0-9]{64})", token)
    if not match:
        return False
    issued, signature = match.groups()
    try:
        age = ((today or date.today()) - date.fromisoformat(issued)).days
    except ValueError:
        return False
    if not 0 <= age < 30:
        return False
    expected = hmac.new(secret.encode("utf-8"), issued.encode("ascii"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature, expected)


def validate_snapshot(snapshot):
    if not isinstance(snapshot, dict) or set(snapshot) != {"updated_at", "updated_ts", "batches"}:
        raise ValueError
    stamp, epoch, batches = snapshot["updated_at"], snapshot["updated_ts"], snapshot["batches"]
    if not isinstance(stamp, str) or type(epoch) is not int or epoch <= 0 or not isinstance(batches, list) or not batches:
        raise ValueError
    moment = datetime.fromisoformat(stamp)
    if moment.utcoffset() is None or int(moment.timestamp()) != epoch:
        raise ValueError
    fields = {"name", "kind", "date", "start", "end", "room", "status"}
    def text(value):
        return isinstance(value, str) and bool(value.strip())
    for batch in batches:
        if (not isinstance(batch, dict) or set(batch) != {"label", "rows"}
                or not text(batch["label"]) or not isinstance(batch["rows"], list)):
            raise ValueError
        for row in batch["rows"]:
            if (not isinstance(row, dict) or set(row) != fields or not all(text(row[key]) for key in ("name", "kind"))
                    or (row["room"] is not None and not text(row["room"]))):
                raise ValueError
            if row["status"] == "pending":
                if any(row[key] is not None for key in ("date", "start", "end", "room")):
                    raise ValueError
            elif row["status"] in ("scheduled", "finished"):
                if (not all(text(row[key]) for key in ("date", "start", "end"))
                        or date.fromisoformat(row["date"]).isoformat() != row["date"]
                        or not all(re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", row[key]) for key in ("start", "end"))
                        or row["start"] >= row["end"]):
                    raise ValueError
            else:
                raise ValueError


def read_exams(authorization, *, secret, path=TARGET):
    if not verify_bearer(secret, authorization):
        return 401, {"code": "auth_required"}, {"Cache-Control": "no-store", "WWW-Authenticate": "Bearer"}
    try:
        with path.open("rb") as stream:
            payload = stream.read(2 * 1024 * 1024 + 1)
        if len(payload) > 2 * 1024 * 1024:
            raise ValueError
        snapshot = json.loads(payload)
        validate_snapshot(snapshot)
    except FileNotFoundError:
        return 503, {"code": "no_data"}, {"Cache-Control": "no-store"}
    except (OSError, ValueError, OverflowError, RecursionError):
        return 502, {"code": "invalid_snapshot"}, {"Cache-Control": "no-store"}
    return 200, snapshot, {"Cache-Control": "private, max-age=300", "Vary": "Authorization"}


def create_router(*, path=TARGET):
    from fastapi import APIRouter, Header
    from fastapi.responses import JSONResponse

    router = APIRouter()

    @router.get("/api/exams")
    def get_exams(authorization: str = Header(default="")):
        status, body, headers = read_exams(authorization, secret=os.environ.get("WEB_PASSWORD"), path=path)
        return JSONResponse(body, status_code=status, headers=headers)

    return router
