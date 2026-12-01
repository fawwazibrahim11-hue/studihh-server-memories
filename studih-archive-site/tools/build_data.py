#!/usr/bin/env python3
"""
Studih Archive — data import.

Reads the DiscordChatExporter-style CSV (AuthorID, Author, Date, Content,
Attachments, Reactions) and writes the compact JSON the viewer loads.

Guarantees
  * Every CSV row becomes exactly one message (nothing is dropped for empty fields).
  * Content, attachments and reactions are copied byte-for-byte (no trimming).
  * Messages are ordered chronologically with a *stable* sort, so rows sharing a
    timestamp (or with an unreadable date) keep their original CSV order.

Usage
  python3 tools/build_data.py path/to/archive.csv site/data/messages.json \
      [--server "The Studih"] [--channel general]
  python3 tools/build_data.py ... --standalone dist/studih-archive-offline.html
"""
import argparse, csv, json, sys, time
from datetime import datetime, timezone
from pathlib import Path

REQUIRED = ["AuthorID", "Author", "Date", "Content", "Attachments", "Reactions"]


def parse_date(raw):
    """ISO-8601 with 7-digit fractions (DiscordChatExporter) -> epoch ms, or None."""
    s = (raw or "").strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        # Python accepts at most 6 fractional digits
        if "." in s:
            head, rest = s.split(".", 1)
            i = 0
            while i < len(rest) and rest[i].isdigit():
                i += 1
            s = head + "." + rest[:i][:6].ljust(6, "0") + rest[i:]
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(round(dt.timestamp() * 1000))
    except ValueError:
        for fmt in ("%d-%b-%y %I:%M %p", "%m/%d/%Y %I:%M %p", "%Y-%m-%d %H:%M:%S"):
            try:
                return int(datetime.strptime(s, fmt).replace(tzinfo=timezone.utc).timestamp() * 1000)
            except ValueError:
                pass
    return None


def build(csv_path, server, channel):
    csv.field_size_limit(sys.maxsize)
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        cols = reader.fieldnames or []
        missing = [c for c in REQUIRED if c not in cols]
        if missing:
            print(f"warning: CSV lacks columns {missing}; they will be treated as empty", file=sys.stderr)
        rows = list(reader)

    names, name_idx = [], {}
    msgs, bad_dates = [], 0
    for n, r in enumerate(rows):
        get = lambda k: (r.get(k) if r.get(k) is not None else "")
        aid = get("AuthorID").strip() or "unknown"
        author = get("Author") or "Unknown User"
        key = (aid, author)
        if key not in name_idx:
            name_idx[key] = len(names)
            names.append([aid, author])
        ts = parse_date(get("Date"))
        if ts is None:
            bad_dates += 1
        msgs.append((n, ts, [name_idx[key], ts, get("Content"), get("Attachments"), get("Reactions")]))

    # stable chronological order; undated rows inherit the previous row's time for sorting
    last = None
    keyed = []
    for n, ts, rec in msgs:
        if ts is not None:
            last = ts
        keyed.append(((ts if ts is not None else (last if last is not None else 0)), n, rec))
    keyed.sort(key=lambda k: (k[0], k[1]))
    ordered = [k[2] for k in keyed]

    dated = [m[1] for m in ordered if m[1] is not None]
    meta = {
        "server": server,
        "channel": channel,
        "source": Path(csv_path).name,
        "count": len(ordered),
        "first": min(dated) if dated else None,
        "last": max(dated) if dated else None,
        "undated": bad_dates,
        "built": int(time.time() * 1000),
    }
    return {"meta": meta, "names": names, "messages": ordered}, len(rows)


def to_json(data):
    """One message per line: small diffs, easy to inspect."""
    head = json.dumps({"meta": data["meta"], "names": data["names"]}, ensure_ascii=False, separators=(",", ":"))
    lines = [json.dumps(m, ensure_ascii=False, separators=(",", ":")) for m in data["messages"]]
    return head[:-1] + ',"messages":[\n' + ",\n".join(lines) + "\n]}\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv")
    ap.add_argument("out")
    ap.add_argument("--server", default="The Studih")
    ap.add_argument("--channel", default="general")
    ap.add_argument("--standalone", help="also write a single offline HTML file (needs site/ next to tools/)")
    a = ap.parse_args()

    data, nrows = build(a.csv, a.server, a.channel)
    assert len(data["messages"]) == nrows, "row count mismatch"
    text = to_json(data)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(text, encoding="utf-8")
    print(f"{nrows} CSV rows -> {len(data['messages'])} messages, {len(data['names'])} author names, "
          f"{data['meta']['undated']} undated -> {a.out} ({len(text.encode())/1e6:.2f} MB)")

    if a.standalone:
        site = Path(__file__).resolve().parent.parent / "site"
        html = (site / "index.html").read_text(encoding="utf-8")
        css = (site / "assets/app.css").read_text(encoding="utf-8")
        js = (site / "assets/app.js").read_text(encoding="utf-8")
        safe = text.replace("</", "<\\/")
        html = html.replace('<link rel="stylesheet" href="assets/app.css">', "<style>\n" + css + "\n</style>")
        html = html.replace('<script src="assets/app.js"></script>',
                            '<script type="application/json" id="archive-data">' + safe + "</script>\n<script>\n" + js + "\n</script>")
        Path(a.standalone).parent.mkdir(parents=True, exist_ok=True)
        Path(a.standalone).write_text(html, encoding="utf-8")
        print(f"standalone -> {a.standalone} ({len(html.encode())/1e6:.2f} MB)")


if __name__ == "__main__":
    main()
