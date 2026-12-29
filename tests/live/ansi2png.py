"""Render captured ANSI screens to SVG and PNG using rsvg-convert."""
import html
import re
import subprocess
import sys
import unicodedata
from pathlib import Path
BASIC = ['#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5', '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff']
CUBE = [0, 95, 135, 175, 215, 255]
SGR = re.compile('\\x1b\\[([0-9;:]*)m')
OTHER = re.compile('\\x1b(?:\\[[0-?]*[ -/]*[@-~]|\\][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)|[@-Z\\\\-_])')

def palette(n):
    if n < 16:
        return BASIC[n]
    if n < 232:
        n -= 16
        return '#%02x%02x%02x' % (CUBE[n // 36], CUBE[n // 6 % 6], CUBE[n % 6])
    v = 8 + 10 * (n - 232)
    return '#%02x%02x%02x' % (v, v, v)

def apply(style, params):
    codes = [int(x) if x else 0 for x in re.split('[;:]', params)] if params else [0]
    while codes:
        n = codes.pop(0)
        if n == 0:
            style.clear()
        elif n == 1:
            style['bold'] = True
        elif n == 2:
            style['dim'] = True
        elif n == 22:
            style.pop('bold', None)
            style.pop('dim', None)
        elif 30 <= n <= 37 or 90 <= n <= 97:
            style['fg'] = palette(n - 30 if n < 90 else n - 82)
        elif 40 <= n <= 47 or 100 <= n <= 107:
            style['bg'] = palette(n - 40 if n < 100 else n - 92)
        elif n in (38, 48) and codes:
            mode = codes.pop(0)
            color = None
            if mode == 5 and codes:
                color = palette(codes.pop(0) % 256)
            elif mode == 2 and len(codes) >= 3:
                color = '#%02x%02x%02x' % tuple((codes.pop(0) % 256 for _ in range(3)))
            if color:
                style['fg' if n == 38 else 'bg'] = color
        elif n == 39:
            style.pop('fg', None)
        elif n == 49:
            style.pop('bg', None)

def cells(text):
    return sum((0 if unicodedata.combining(c) else 2 if unicodedata.east_asian_width(c) in 'WF' else 1 for c in text))

def render(path):
    light = 'light' in path.name.lower()
    bg = '#ffffff' if light else '#1e1e1e'
    fg = '#1e1e1e' if light else '#d4d4d4'
    lines = path.read_text().splitlines()
    match = re.match(r'(fullscreen|inline)-(?:dark|light)-(\d+)-', path.name)
    width = int(match.group(2)) if match else max([cells(OTHER.sub('', SGR.sub('', x))) for x in lines] + [1])
    height = (50 if match.group(1) == 'fullscreen' else 120) if match else max(1, len(lines))
    cw = 9
    ch = 18
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{(width + 2) * cw}" height="{(height + 2) * ch}"><rect width="100%" height="100%" fill="{bg}"/><g font-family="Noto Sans Mono, monospace" font-size="14" xml:space="preserve">']
    style = {}
    for y, line in enumerate(lines):
        x = 0
        pos = 0
        for match in list(SGR.finditer(line)) + [None]:
            end = match.start() if match else len(line)
            text = OTHER.sub('', line[pos:end])
            size = cells(text)
            if text:
                xx = cw + x * cw
                yy = ch + y * ch
                if style.get('bg'):
                    out.append(f'''<rect x="{xx}" y="{yy}" width="{size * cw}" height="{ch}" fill="{style['bg']}"/>''')
                out.append(f'''<text x="{xx}" y="{yy + 14}" fill="{style.get('fg', fg)}" font-weight="{('bold' if style.get('bold') else 'normal')}" opacity="{(0.6 if style.get('dim') else 1)}">{html.escape(text)}</text>''')
                x += size
            if match:
                apply(style, match.group(1))
                pos = match.end()
    out.append('</g></svg>')
    svg = path.with_suffix('.svg')
    svg.write_text(''.join(out))
    subprocess.run(['rsvg-convert', '-o', str(path.with_suffix('.png')), str(svg)], check=True)
if __name__ == '__main__':
    for file in sorted(Path(sys.argv[1]).glob('*.ansi')):
        render(file)
