# python_check.py - syntax check of a Python script for the Ferric editor
# The app passes this text to the script interpreter with -c, followed by the script name.
# The source comes from stdin as UTF-8. It is compiled, never run, and nothing is written.

import json
import sys

name = sys.argv[1] if len(sys.argv) > 1 else "<script>"

items = []
try:
    src = sys.stdin.buffer.read().decode("utf-8")
    compile(src, name, "exec")
except SyntaxError as e:
    # IndentationError and TabError are SyntaxErrors too.
    line = e.lineno or 1
    col = e.offset or 1
    items = [{
        "line": line,
        "col": col,
        "end_line": e.end_lineno or line,
        "end_col": e.end_offset or col + 1,
        "message": str(e.msg),
    }]
except ValueError as e:
    # For example a null byte in the source, or bytes that are not UTF-8.
    items = [{"line": 1, "col": 1, "end_line": 1, "end_col": 2, "message": str(e)}]

# The one line of output: a list of {line, col, end_line, end_col, message}, all 1-based.
sys.stdout.write(json.dumps(items) + "\n")
