// Makes the app's home-screen icons: the envelope with its spruce seal on a full square of green. Phones round or crop the
// square themselves, so there is no tile of our own. Run after changing the logo: npm run icons
import sharp from 'sharp';

// How big the envelope is drawn. The maskable one is smaller: Android crops it to a circle or rounded square.
const ICONS: [file: string, size: number, scale: number][] = [
  ['public/icon-192.png', 192, 1.12],
  ['public/icon-512.png', 512, 1.12],
  ['public/icon-maskable-512.png', 512, 0.9],
  ['src/app/apple-icon.png', 180, 1.12],
];

const svg = (size: number, scale: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f2a23"/><stop offset="1" stop-color="#1d4a3c"/></linearGradient><clipPath id="c"><rect x="7" y="12" width="34" height="24" rx="4.5"/></clipPath></defs>
<rect width="48" height="48" fill="url(#g)"/>
<g transform="translate(24 24) scale(${scale}) translate(-24 -24)">
<rect x="7" y="12" width="34" height="24" rx="4.5" fill="#f2efe4"/>
<path d="M5 10 H43 L24 27.5 Z" fill="#ddd7c4" clip-path="url(#c)"/>
<path d="M24 16 L28.8 22.5 H26.6 L31 29.5 H17 L21.4 22.5 H19.2 Z" fill="#1d4a3c" stroke="#f2efe4" stroke-width="1.6" stroke-linejoin="round" paint-order="stroke"/>
</g></svg>`);

for (const [file, size, scale] of ICONS) {
  await sharp(svg(size, scale), { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toFile(file);
}
console.log(`${ICONS.length} icons written`);
