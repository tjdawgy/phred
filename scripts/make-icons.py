"""Make the app icons from the artwork in assets/icon-original.png.

The original is a white "P" on a rounded black square, on a white page. iOS
rounds icon corners itself, so this lifts the white letter out by brightness
and places it on a plain square of one solid color (no white corners, no
gradient), then writes the sizes the app needs into public/.

Run with: npm run icons   (needs Python 3 with Pillow: pip install pillow)
"""
import re

from PIL import Image

SRC = 'assets/icon-original.png'
# Background: the app's `bg` color from the shared theme file.
_hex = re.search(r"bg: '#([0-9A-Fa-f]{6})'", open('src/theme.ts').read()).group(1)
BG = tuple(int(_hex[i:i + 2], 16) for i in (0, 2, 4))
FG = (252, 251, 245)  # the letter's off-white

im = Image.open(SRC).convert('RGB')
w, h = im.size
px = im.load()

# Find the dark square along the middle row and column.
dark = lambda p: sum(p) < 120
xs = [x for x in range(w) if dark(px[x, h // 2])]
ys = [y for y in range(h) if dark(px[w // 2, y])]
left, right, top, bottom = xs[0], xs[-1], ys[0], ys[-1]

# Only look for the letter away from the square's rounded corners.
inset = (right - left) // 10
x0, x1 = left + inset // 2, right - inset // 2
y0, y1 = top + inset, bottom - inset

# Letter opacity from brightness (keeps smooth, anti-aliased edges).
lum = im.convert('L')
alpha = Image.new('L', (w, h), 0)
region = lum.crop((x0, y0, x1, y1)).point(lambda v: max(0, min(255, (v - 40) * 255 // 180)))
alpha.paste(region, (x0, y0))

out = Image.new('RGB', (w, h), BG)
out.paste(Image.new('RGB', (w, h), FG), (0, 0), alpha)
square = out.crop((left, top, right + 1, bottom + 1)).resize((1024, 1024), Image.LANCZOS)


def save(size, path, scale=1.0):
    if scale == 1.0:
        img = square.resize((size, size), Image.LANCZOS)
    else:
        # Maskable icons get cropped to a circle; shrink the art to stay inside.
        img = Image.new('RGB', (size, size), BG)
        inner = round(size * scale)
        img.paste(square.resize((inner, inner), Image.LANCZOS), ((size - inner) // 2,) * 2)
    img.save(path, optimize=True)


save(180, 'public/apple-touch-icon.png')
save(192, 'public/pwa-192x192.png')
save(512, 'public/pwa-512x512.png')
save(512, 'public/maskable-512x512.png', scale=0.8)
print('Icons written to public/')
