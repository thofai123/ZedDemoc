#!/usr/bin/env python3
"""One-off: turn every colour in src/index.css into a light/dark theme token. Run once, then delete."""
import re, colorsys, sys
import os
CSS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'index.css')
src = open(CSS).read()

def parse(h):
    h = h.lstrip('#')
    if len(h) == 3: h = ''.join(c*2 for c in h)
    return tuple(int(h[i:i+2], 16)/255 for i in (0, 2, 4)), h.lower()

def hexs(rgb): return '#' + ''.join(f'{round(max(0,min(1,c))*255):02x}' for c in rgb)

def adjust(rgb, L, S):
    h, _, _ = colorsys.rgb_to_hls(*rgb)
    return hexs(colorsys.hls_to_rgb(h, L, S))

NAVY = 217 / 360
def hls(h, l, s): return hexs(colorsys.hls_to_rgb(h, l, s))
def is_neutral(h, s): return s < 0.5 or 190 <= h * 360 <= 240

def dark_bg(rgb):
    h, l, s = colorsys.rgb_to_hls(*rgb)
    if l >= 0.75:                       # surfaces, tints, borders -> deep navy family
        nl = 0.115 + (1 - l) * 0.9 if l >= 0.9 else 0.20 + (0.9 - l) * 0.45
        return hls(NAVY, nl, 0.32) if is_neutral(h, s) else hls(h, nl, min(s, 0.45))
    if s > 0.45 and l >= 0.25:          # brand / status fills
        return adjust(rgb, l + (0.66 - l) * 0.45 if l < 0.66 else l, s)
    if l < 0.25: return hls(h, 0.27, min(s, 0.4))   # dark fills (e.g. navy buttons) lift slightly
    return hls(NAVY, max(0.32, min(0.6, 1 - l)), min(s, 0.3))

def dark_fg(rgb):
    h, l, s = colorsys.rgb_to_hls(*rgb)
    if l >= 0.85: return hexs(rgb)      # white text on coloured buttons stays white
    if l < 0.32: return hls(h, 0.93 - l * 0.4, min(s, 0.25))   # headings / body text -> near white
    if s > 0.45: return adjust(rgb, max(l, 0.68), min(s, 0.85))
    return adjust(rgb, max(0.5, min(0.92, 0.95 - l * 0.55)), min(s, 0.3))

used = {}  # name -> (light, dark)
HEX = r'#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b'
WHITE = r'(?<![-\w#])white(?![-\w])'

def repl_value(prop, value):
    kind = 'fg' if prop.strip().lower() in ('color', 'caret-color', '-webkit-text-fill-color') else 'bg'
    def sub(m):
        token = m.group(0)
        rgb, h = parse('#ffffff' if token.lower() == 'white' else token)
        name = f'--{kind}-{h}'
        used[name] = ('#' + h, (dark_fg if kind == 'fg' else dark_bg)(rgb))
        return f'var({name})'
    def sub_rgba(m):
        a = m.group(1)
        name = '--bg-white-' + a.lstrip('.').replace('.', '')
        used[name] = (f'rgba(255, 255, 255, {a})', f'rgba(18, 27, 43, {a})')
        return f'var({name})'
    if kind == 'bg':
        value = re.sub(r'rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([0-9.]+)\s*\)', sub_rgba, value)
    value = re.sub(HEX, sub, value)
    return re.sub(WHITE, sub, value)

# rewrite declarations "prop: value" inside rule bodies (skip selectors/at-rules)
out, i = [], 0
decl = re.compile(r'([\w-]+)(\s*:\s*)([^;{}]+)(?=[;}])')
def body_sub(body): return decl.sub(lambda m: m.group(1) + m.group(2) + repl_value(m.group(1), m.group(3)), body)
src2 = re.sub(r'\{([^{}]*)\}', lambda m: '{' + body_sub(m.group(1)) + '}', src)

light = '\n'.join(f'  {k}: {v[0]};' for k, v in sorted(used.items()))
dark = '\n'.join(f'  {k}: {v[1]};' for k, v in sorted(used.items()))
header = f"""/*
 * Colour tokens. Every colour in this file is a variable named after its light-mode value
 * (--bg-xxxxxx for backgrounds/borders/fills, --fg-xxxxxx for text). Light mode is unchanged;
 * dark mode (html[data-theme="dark"]) swaps in a darker surface / lighter text for each one.
 * Generated once — to add a colour, add both a light and a dark value below.
 */
:root {{
  color-scheme: light;
{light}
}}
:root[data-theme="dark"] {{
  color-scheme: dark;
{dark}
}}

"""
open(CSS, 'w').write(header + src2)
print(len(used), 'tokens')
