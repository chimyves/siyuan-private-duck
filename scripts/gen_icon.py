# Generate icon.png (160x160) with pure stdlib: yellow rounded square + simple duck
import zlib, struct

W = H = 160
px = [[(0, 0, 0, 0)] * W for _ in range(H)]

def fill_circle(cx, cy, r, color):
    for y in range(H):
        for x in range(W):
            if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                px[y][x] = color

def fill_round_rect(x0, y0, x1, y1, r, color):
    for y in range(H):
        for x in range(W):
            if x0 + r <= x <= x1 - r and y0 <= y <= y1:
                px[y][x] = color
            elif x0 <= x <= x1 and y0 + r <= y <= y1 - r:
                px[y][x] = color
            elif x0 <= x < x0 + r and y0 <= y < y0 + r and (x - (x0 + r)) ** 2 + (y - (y0 + r)) ** 2 <= r * r:
                px[y][x] = color
            elif x1 - r < x <= x1 and y0 <= y < y0 + r and (x - (x1 - r)) ** 2 + (y - (y0 + r)) ** 2 <= r * r:
                px[y][x] = color
            elif x0 <= x < x0 + r and y1 - r < y <= y1 and (x - (x0 + r)) ** 2 + (y - (y1 - r)) ** 2 <= r * r:
                px[y][x] = color
            elif x1 - r < x <= x1 and y1 - r < y <= y1 and (x - (x1 - r)) ** 2 + (y - (y1 - r)) ** 2 <= r * r:
                px[y][x] = color

YELLOW = (255, 202, 40, 255)
BODY = (255, 224, 130, 255)
ORANGE = (243, 145, 33, 255)
DARK = (66, 55, 20, 255)

fill_round_rect(8, 8, 151, 151, 28, YELLOW)
# body
fill_circle(78, 92, 34, BODY)
# head
fill_circle(96, 56, 22, BODY)
# bill
fill_circle(124, 60, 9, ORANGE)
# eye
fill_circle(101, 50, 4, DARK)

raw = b""
for y in range(H):
    raw += b"\x00"
    for x in range(W):
        raw += bytes(px[y][x])

def chunk(tag, data):
    c = struct.pack(">I", len(data)) + tag + data
    c += struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    return c

png = b"\x89PNG\r\n\x1a\n"
png += chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 6, 0, 0, 0))
png += chunk(b"IDAT", zlib.compress(raw, 9))
png += chunk(b"IEND", b"")

import os
out = os.path.join(os.path.dirname(__file__), "..", "icon.png")
with open(out, "wb") as f:
    f.write(png)
print("icon.png written:", os.path.abspath(out))
