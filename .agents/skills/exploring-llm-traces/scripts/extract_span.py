"""Extract the full input/output of the events with the given ids: a span's state, or a generation's messages.

Usage:
  python3 scripts/extract_span.py FILE EVENT_ID [EVENT_ID ...]

EVENT_ID is the `id=` value that print_timeline.py prints for each event.

Env vars:
  MAX_LEN  — truncation limit (default 0 = unlimited)
"""

import json
import os
import re
import sys

# An event is selected by id and not by name, because a span name is free text from the traced application and
# must never be typed on a shell command line. An id of this shape has no character that a shell interprets.
# Keep in sync with print_timeline.py.
SHELL_SAFE_ID = re.compile(r"[0-9A-Fa-f-]{1,64}")


def load_trace_file(path):
    with open(path) as f:
        raw = json.load(f)
    if isinstance(raw, list) and raw and raw[0].get("type") == "text":
        raw = json.loads(raw[0]["text"])
    results = raw.get("results", raw)
    return [results] if isinstance(results, dict) else results


def one_line(val):
    # A value from the trace must not start a line of its own or carry a terminal control character, or it could
    # imitate the `id=` line that the reader copies to a command line.
    return " ".join("".join(ch if ch.isprintable() else " " for ch in str(val)).split())


def truncate(text, max_len):
    if max_len <= 0 or len(text) <= max_len:
        return text
    return text[:max_len] + f"... [{len(text)} chars total]"


if len(sys.argv) < 3:
    print("Usage: python3 extract_span.py FILE EVENT_ID [EVENT_ID ...]", file=sys.stderr)
    sys.exit(1)

event_ids = {arg.lower() for arg in sys.argv[2:]}
if not all(SHELL_SAFE_ID.fullmatch(event_id) for event_id in event_ids):
    print("EVENT_ID must be an `id=` value from print_timeline.py, not a span name.", file=sys.stderr)
    sys.exit(1)

max_len = int(os.environ.get("MAX_LEN", "0"))

traces = load_trace_file(sys.argv[1])
found = 0
for trace in traces:
    events = sorted(trace.get("events", []), key=lambda e: e.get("createdAt", ""))
    for ev in events:
        if str(ev.get("id", "")).lower() not in event_ids:
            continue
        p = ev.get("properties", {})
        name = p.get("$ai_span_name", p.get("$ai_model", ev.get("event", "?")))
        found += 1
        error = " [ERROR]" if p.get("$ai_is_error") else ""
        print(f"\n{'='*80}")
        print(one_line(f"SPAN: {name}  ({p.get('$ai_latency', '?')}s){error}"))
        print(one_line(f"Created: {ev.get('createdAt', '?')}"))
        print(one_line(f"Parent: {p.get('$ai_parent_id', '(root)')}"))
        print(f"{'='*80}")

        inp = p.get("$ai_input_state", p.get("$ai_input"))
        out = p.get("$ai_output_state", p.get("$ai_output_choices"))

        if inp is not None:
            formatted = json.dumps(inp, indent=2, default=str) if not isinstance(inp, str) else inp
            print(f"\n--- INPUT ---")
            print(truncate(formatted, max_len))

        if out is not None:
            formatted = json.dumps(out, indent=2, default=str) if not isinstance(out, str) else out
            print(f"\n--- OUTPUT ---")
            print(truncate(formatted, max_len))

        if not inp and not out:
            print("\n  (no input or output)")

if found == 0:
    print(f"No events with id {', '.join(sorted(event_ids))} found.", file=sys.stderr)
    sys.exit(1)
