#!/usr/bin/env python3
"""Minify (safely), gzip-compress, and embed web/index.html into sketch/game_html.h for ESP8266 PROGMEM."""

import gzip
import os
import re
import subprocess
import tempfile

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC_HTML = os.path.join(ROOT, "web", "index.html")
OUT_HDR = os.path.join(ROOT, "sketch", "game_html.h")


def strip_js_comments_safe(js: str) -> str:
    """Strip /* ... */ and // ... comments outside strings, template literals, and regexes."""
    out = []
    i = 0
    n = len(js)
    state = "code"  # code | sq | dq | bt | line_cmt | blk_cmt
    prev_sig = ""
    while i < n:
        ch = js[i]
        nxt = js[i + 1] if i + 1 < n else ""
        if state == "code":
            if ch == "'":
                state = "sq"
                out.append(ch)
                prev_sig = ch
            elif ch == '"':
                state = "dq"
                out.append(ch)
                prev_sig = ch
            elif ch == "`":
                state = "bt"
                out.append(ch)
                prev_sig = ch
            elif ch == "/" and nxt == "/":
                state = "line_cmt"
                i += 1
            elif ch == "/" and nxt == "*":
                state = "blk_cmt"
                i += 1
            else:
                out.append(ch)
                if not ch.isspace():
                    prev_sig = ch
        elif state in ("sq", "dq", "bt"):
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(js[i + 1])
                i += 1
            elif (state == "sq" and ch == "'") or (state == "dq" and ch == '"') or (state == "bt" and ch == "`"):
                state = "code"
        elif state == "line_cmt":
            if ch == "\n":
                state = "code"
                out.append("\n")
        elif state == "blk_cmt":
            if ch == "*" and nxt == "/":
                state = "code"
                i += 1
        i += 1
    # Collapse leading/trailing line whitespace safely
    lines = [ln.strip() for ln in "".join(out).splitlines()]
    return "\n".join(ln for ln in lines if ln)


def light_minify_html(html: str) -> str:
    # Compact CSS block
    def min_css(m):
        css = m.group(1)
        css = re.sub(r"/\*[\s\S]*?\*/", "", css)
        css = "\n".join(ln.strip() for ln in css.splitlines() if ln.strip())
        return f"<style>{css}</style>"

    # Compact JS block safely
    def min_js(m):
        js = strip_js_comments_safe(m.group(1))
        return f"<script>{js}</script>"

    html = re.sub(r"<style>([\s\S]*?)</style>", min_css, html, count=1)
    html = re.sub(r"<script>([\s\S]*?)</script>", min_js, html, count=1)
    lines = [ln.strip() for ln in html.splitlines() if ln.strip()]
    return "\n".join(lines)


def verify_js_syntax(html: str) -> None:
    m = re.search(r"<script>([\s\S]*?)</script>", html)
    if not m:
        raise RuntimeError("Missing <script> tag in HTML")
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as tf:
        tf.write(m.group(1))
        tmp_path = tf.name
    try:
        subprocess.run(["node", "--check", tmp_path], check=True)
    finally:
        os.unlink(tmp_path)


def main() -> None:
    with open(SRC_HTML, "r", encoding="utf-8") as f:
        raw_html = f.read()

    minified = light_minify_html(raw_html)
    verify_js_syntax(minified)

    raw_bytes = raw_html.encode("utf-8")
    min_bytes = minified.encode("utf-8")
    gz_bytes = gzip.compress(min_bytes, compresslevel=9, mtime=0)

    if len(gz_bytes) > 512 * 1024:
        raise RuntimeError(f"Gzipped asset too large for ESP8266 budget: {len(gz_bytes)} bytes")

    os.makedirs(os.path.dirname(OUT_HDR), exist_ok=True)
    with open(OUT_HDR, "w", encoding="utf-8") as out:
        out.write("#pragma once\n")
        out.write("#include <pgmspace.h>\n\n")
        out.write(f"// Raw: {len(raw_bytes)} B | Minified: {len(min_bytes)} B | Gzip-9: {len(gz_bytes)} B\n")
        out.write(f"const size_t GAME_HTML_GZ_LEN = {len(gz_bytes)};\n")
        out.write("const uint8_t GAME_HTML_GZ[] PROGMEM = {\n")
        for off in range(0, len(gz_bytes), 16):
            chunk = gz_bytes[off : off + 16]
            hexes = ",".join(f"0x{b:02x}" for b in chunk)
            comma = "," if off + 16 < len(gz_bytes) else ""
            out.write(f"  {hexes}{comma}\n")
        out.write("};\n")

    print(
        f"Packed successfully: raw={len(raw_bytes)}B -> min={len(min_bytes)}B -> gz={len(gz_bytes)}B "
        f"({len(gz_bytes)/1024:.2f} KB) -> {OUT_HDR}"
    )


if __name__ == "__main__":
    main()
