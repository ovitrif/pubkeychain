# /// script
# dependencies = ["pykeepass"]
# ///
"""Give demo entries a past: earlier versions in their KeePass history, dated over the last year.

uv run media/demo_history.py media/assets/demo.kdbx [more.kdbx ...]
Entries that already have seeded versions are left alone.
"""

import sys
from datetime import datetime, timezone

from pykeepass import PyKeePass

PASSWORD = "Desk-Test-Passphrase-42"
SEEDED_BEFORE = datetime(2026, 10, 1, tzinfo=timezone.utc)

# Oldest first; each version lists the fields that differed from the entry as it is now.
PAST = {
    "Work/Dev/GitHub": [
        ("2025-11-03 09:12", {"username": "ovi-trif", "password": "gh-Tr4il-0ld-pass", "notes": ""}),
        ("2026-02-14 18:40", {"password": "gh-Tr4il-0ld-pass", "notes": ""}),
        ("2026-06-20 11:05", {"password": "Wn7q-Lp2x-Hs9v", "notes": ""}),
    ],
    "Work/Infra/AWS": [
        ("2026-01-10 08:00", {"password": "aws-Q1-7Fh2kLm9", "url": "https://signin.aws.amazon.com"}),
        ("2026-04-10 08:00", {"password": "aws-Q2-pX4n8Rt1"}),
        ("2026-07-10 08:00", {"password": "aws-Q3-Zc6v3Bq0"}),
    ],
    "Personal/Email/Proton": [
        ("2025-12-01 20:30", {"username": "ovitrif@protonmail.com", "password": "pm-Old-Secret-11"}),
    ],
    "Finance/Kraken": [
        ("2026-03-22 14:15", {"otp": ""}),
        ("2026-05-05 09:48", {"password": "kr-B3fore-2FA-x"}),
    ],
    "Home/Wi-Fi": [
        ("2026-03-01 17:00", {"password": "home-wifi-2025"}),
    ],
}

FIELDS = ("username", "password", "url", "notes", "otp")


def when(stamp: str) -> datetime:
    return datetime.strptime(stamp, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)


def tidy(el) -> None:
    """Keep KeePass's element order (Strings together, History last) and drop empty optional fields."""
    for s in el.findall("String"):
        if s.findtext("Key") in ("Notes", "otp", "URL") and not (s.findtext("Value") or ""):
            el.remove(s)
    times = el.find("Times")
    for tag in ("Binary", "String"):
        for s in reversed(el.findall(tag)):
            el.remove(s)
            times.addnext(s)
    history = el.find("History")
    if history is not None:
        el.remove(history)
        el.append(history)
        for h in history.findall("Entry"):
            tidy(h)


def seed(path: str) -> None:
    kp = PyKeePass(path, password=PASSWORD)
    changed = 0
    for ref, versions in PAST.items():
        entry = kp.find_entries(path=ref.split("/"), first=True)
        if entry is None:
            print(f"{path}: no {ref}, skipped")
            continue
        if any(h.mtime < SEEDED_BEFORE for h in entry.history):
            continue
        now = {f: getattr(entry, f) for f in FIELDS}
        mtime = entry.mtime
        later = list(entry.history)
        for h in later:
            entry._element.find("History").remove(h._element)
        for stamp, diff in versions:
            for f in FIELDS:
                setattr(entry, f, diff.get(f, now[f]) or "")
            entry.mtime = when(stamp)
            entry.save_history()
        for h in later:
            entry._element.find("History").append(h._element)
        for f in FIELDS:
            setattr(entry, f, now[f] or "")
        entry.mtime = mtime
        tidy(entry._element)
        changed += 1
    kp.save()
    print(f"{path}: seeded {changed} entries")


for p in sys.argv[1:]:
    seed(p)
