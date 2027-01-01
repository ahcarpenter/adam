"""Search for a keyword across all event properties in a trace.

Usage:
  python3 scripts/search_traces.py FILE TERM_FILE

TERM_FILE is a text file that holds the search text. The search text is read from a file and not from the command
line, because it is often copied from a trace, and trace content must never be typed on a shell command line.
"""

import json
import re
import sys

# The id is what extract_span.py takes on its command line, so it is printed only in a shape that has no character
# a shell interprets. Keep in sync with extract_span.py.
SHELL_SAFE_ID = re.compile(r"[0-9A-Fa-f-]{1,64}")


def load_trace_file(path):
    with open(path) as f:
        raw = json.load(f)
    # Claude Code persists large MCP tool results as [{"type": "text", "text": "<json>"}] — unwrap to get the actual trace data.
    if isinstance(raw, list) and raw and raw[0].get("type") == "text":
        raw = json.loads(raw[0]["text"])
    # Both query-llm-trace and query-llm-traces-list return {"results": [...]}, but handle a bare trace object too.
    results = raw.get("results", raw)
    return [results] if isinstance(results, dict) else results


def one_line(val):
    # A value from the trace must not start a line of its own or carry a terminal control character, or it could
    # imitate the `id=` line that the reader copies to a command line.
    return " ".join("".join(ch if ch.isprintable() else " " for ch in str(val)).split())


def search_obj(obj, term, path=""):
    if isinstance(obj, str):
        if term in obj.lower():
            idx = obj.lower().index(term)
            start, end = max(0, idx - 80), min(len(obj), idx + len(term) + 80)
            yield path, obj[start:end]
    elif isinstance(obj, dict):
        for k, v in obj.items():
            yield from search_obj(v, term, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from search_obj(v, term, f"{path}[{i}]")


if len(sys.argv) != 3:
    print("Usage: python3 search_traces.py FILE TERM_FILE", file=sys.stderr)
    sys.exit(1)

with open(sys.argv[2]) as f:
    term = f.read().strip("\r\n").lower()
if not term:
    print(f"{sys.argv[2]} is empty: write the search text to it first.", file=sys.stderr)
    sys.exit(1)

traces = load_trace_file(sys.argv[1])
for trace in traces:
    for ev in trace.get("events", []):
        p = ev.get("properties", {})
        name = p.get("$ai_span_name", p.get("$ai_model", ev.get("event", "?")))
        event_id = str(ev.get("id", ""))
        shown_id = event_id if SHELL_SAFE_ID.fullmatch(event_id) else "(not a hex or UUID id, not shown)"
        for path, snippet in search_obj(p, term):
            print("\n" + one_line(f"[{ev.get('createdAt', '?')}] {name} -> {path}"))
            print(f"  id={shown_id}")
            print("  " + one_line(f"...{snippet}..."))
