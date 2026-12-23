// Draws the app icons from the Classic theme's own pixel sprites and writes
// them as PNG files to public/icons. Run with: npm run icons
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { classic } from '../src/themes/classic/theme.ts';

const OUT = new URL('../public/icons/', import.meta.url);
mkdirSync(OUT, { recursive: true });

function hex(c) {
  const v = c.replace('#', '');
  return [
    parseInt(v.slice(0, 2), 16),
    parseInt(v.slice(2, 4), 16),
    parseInt(v.slice(4, 6), 16),
    255,
  ];
}

/** A 16x16 pixel picture: the snake's head eyeing an apple, on the page colour. */
function picture() {
  const W = 16;
  const px = Array.from({ length: W * W }, () => null);
  const put = (sprite, ox, oy) => {
    sprite.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch !== '.') px[(oy + y) * W + ox + x] = classic.palette[ch];
      }),
    );
  };
  // Body coming in from the bottom left, then the head facing right.
  const c = classic.colors;
  for (let x = 0; x < 6; x++) {
    for (let y = 9; y < 15; y++)
      px[y * W + x] = y === 14 ? c.snakeOutline : y === 10 ? c.snakeHighlight : c.snakeBody;
  }
  for (let y = 9; y < 15; y++) {
    for (let x = 1; x < 7; x++) {
      if (y >= 9) px[y * W + x] = px[y * W + x] ?? c.snakeBody;
    }
  }
  const head = classic.sprites.headOpen ?? classic.sprites.head;
  // Rotate the up-facing head to face right.
  const n = head.length;
  const right = Array.from({ length: n }, (_, y) =>
    Array.from({ length: n }, (_, x) => head[n - 1 - x][y]).join(''),
  );
  put(right, 5, 8);
  put(classic.sprites.food[0], 8, 1);
  return px;
}

function png(size, { pad = 0, bg = classic.colors.page } = {}) {
  const pic = picture();
  const inner = size - pad * 2;
  const scale = Math.floor(inner / 16);
  const off = Math.floor((size - scale * 16) / 2);
  const bgc = hex(bg);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const sx = Math.floor((x - off) / scale);
      const sy = Math.floor((y - off) / scale);
      let col = bgc;
      if (sx >= 0 && sy >= 0 && sx < 16 && sy < 16) {
        const p = pic[sy * 16 + sx];
        if (p) col = hex(p);
      }
      raw.set(col, y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const chunks = [];
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    chunks.push(len, td, crc);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  chunk('IHDR', ihdr);
  chunk('IDAT', deflateSync(raw, { level: 9 }));
  chunk('IEND', Buffer.alloc(0));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks]);
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const files = {
  'icon-192.png': png(192, { pad: 16 }),
  'icon-512.png': png(512, { pad: 32 }),
  // Maskable icons keep the picture inside the central safe zone.
  'icon-maskable-512.png': png(512, { pad: 96 }),
  'apple-touch-icon.png': png(180, { pad: 18 }),
  'favicon-32.png': png(32),
};
for (const [name, data] of Object.entries(files)) writeFileSync(new URL(name, OUT), data);
console.log('icons written:', Object.keys(files).join(', '));
