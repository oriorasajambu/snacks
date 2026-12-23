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

const G = 22;

/** A 22x22 pixel picture: the snake, jaws open, about to eat an apple. */
function picture() {
  const px = Array.from({ length: G * G }, () => null);
  const put = (sprite, ox, oy) => {
    sprite.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch !== '.') px[(oy + y) * G + ox + x] = classic.palette[ch];
      }),
    );
  };
  const rotateRight = (sprite) => {
    const n = sprite.length;
    return Array.from({ length: n }, (_, y) =>
      Array.from({ length: n }, (_, x) => sprite[n - 1 - x][y]).join(''),
    );
  };
  const c = classic.colors;
  // Body tube coming in from the left, in the cell row of the head (rows 8-13).
  for (let x = 0; x < 6; x++) {
    for (let y = 8; y < 14; y++) {
      px[y * G + x] = y === 13 ? c.snakeOutline : y === 9 ? c.snakeHighlight : c.snakeBody;
    }
  }
  put(rotateRight(classic.sprites.headOpen ?? classic.sprites.head), 3, 5);
  put(classic.sprites.food[0], 14, 7);
  return px;
}

function png(size, { pad = 0, bg = classic.colors.page } = {}) {
  const pic = picture();
  const inner = size - pad * 2;
  const scale = Math.floor(inner / G);
  const off = Math.floor((size - scale * G) / 2);
  const bgc = hex(bg);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const sx = Math.floor((x - off) / scale);
      const sy = Math.floor((y - off) / scale);
      let col = bgc;
      if (sx >= 0 && sy >= 0 && sx < G && sy < G) {
        const p = pic[sy * G + sx];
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
