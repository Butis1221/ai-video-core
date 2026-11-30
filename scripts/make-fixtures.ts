/**
 * Generates the SYNTHETIC fixture images used by tests and demos (no real product photos are
 * bundled). They are illustrations drawn with SVG, clearly not photographs: replace them with real
 * photos in fixtures/<name>/assets/ to evaluate real-world quality.
 *
 *   pnpm tsx scripts/make-fixtures.ts
 */
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', 'fixtures');

function headphone(opts: { body: string; accent: string; cushion: string; folded?: boolean }) {
  const { body, accent, cushion } = opts;
  const cup = (cx: number, flip: number) => `
    <g transform="translate(${cx} 640) scale(${flip} 1)">
      <rect x="-26" y="-250" width="52" height="150" rx="22" fill="url(#metal)"/>
      <ellipse cx="0" cy="0" rx="150" ry="185" fill="url(#cupShade)"/>
      <ellipse cx="0" cy="0" rx="150" ry="185" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="3"/>
      <ellipse cx="-22" cy="-8" rx="104" ry="138" fill="url(#cupFace)"/>
      <ellipse cx="-22" cy="-8" rx="58" ry="80" fill="none" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2"/>
      <circle cx="-22" cy="-8" r="16" fill="${accent}" opacity="0.85"/>
      <path d="M 120 -120 Q 175 0 120 120" stroke="${cushion}" stroke-width="44" fill="none" stroke-linecap="round"/>
      <path d="M 128 -110 Q 168 0 128 110" stroke="#ffffff" stroke-opacity="0.12" stroke-width="6" fill="none" stroke-linecap="round"/>
    </g>`;
  return `
  <defs>
    <linearGradient id="band" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${body}" stop-opacity="1"/><stop offset="1" stop-color="#000" stop-opacity="0.85"/></linearGradient>
    <linearGradient id="metal" x1="0" x2="1"><stop offset="0" stop-color="#9aa0a6"/><stop offset="0.5" stop-color="#eef1f4"/><stop offset="1" stop-color="#7b8085"/></linearGradient>
    <radialGradient id="cupShade" cx="0.35" cy="0.3" r="0.9"><stop offset="0" stop-color="${body}" stop-opacity="1"/><stop offset="0.7" stop-color="${body}"/><stop offset="1" stop-color="#000"/></radialGradient>
    <radialGradient id="cupFace" cx="0.3" cy="0.25" r="0.9"><stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/><stop offset="1" stop-color="#000000" stop-opacity="0.25"/></radialGradient>
    <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="28"/></filter>
  </defs>
  <ellipse cx="600" cy="905" rx="420" ry="42" fill="#000" opacity="0.28" filter="url(#soft)"/>
  <path d="M 330 470 C 330 140, 870 140, 870 470" stroke="url(#band)" stroke-width="70" fill="none" stroke-linecap="round"/>
  <path d="M 360 430 C 380 200, 820 200, 840 430" stroke="${cushion}" stroke-width="26" fill="none" stroke-linecap="round" opacity="0.9"/>
  ${cup(330, 1)}
  ${cup(870, -1)}`;
}

async function svgToFile(svg: string, w: number, h: number, file: string, format: 'jpg' | 'png' | 'webp' = 'jpg') {
  const img = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${svg}</svg>`));
  await mkdir(path.dirname(file), { recursive: true });
  if (format === 'jpg') await img.flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toFile(file);
  else if (format === 'webp') await img.webp({ quality: 90 }).toFile(file);
  else await img.png().toFile(file);
}

async function product() {
  const dir = path.join(root, 'product-demo', 'assets');
  const hp = headphone({ body: '#2b2f36', accent: '#c9a46a', cushion: '#3a3f47' });
  // Front: studio light grey background, like a typical marketplace photo.
  await svgToFile(
    `<defs><radialGradient id="bg" cx="0.5" cy="0.4" r="0.8"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dfe2e6"/></radialGradient></defs>
     <rect width="1200" height="1200" fill="url(#bg)"/>${hp}`,
    1200, 1200, path.join(dir, 'front.jpg'),
  );
  // Cut-out PNG with alpha (tests alpha preservation).
  await svgToFile(hp, 1200, 1200, path.join(dir, 'cutout.png'), 'png');
  // Detail: close-up of the ear cushion, cropped from a 3x render.
  const big = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="#e9e6e1"/>${hp}</svg>`), { density: 216 })
    .extract({ left: 520, top: 1100, width: 1500, height: 1500 })
    .png()
    .toBuffer();
  const detail = await sharp(big).resize(1080, 1080).jpeg({ quality: 90 }).toBuffer();
  await writeFile(path.join(dir, 'detail.jpg'), detail);
  // Lifestyle: warm desk scene, landscape photo (tests contain-fit of wide images).
  await svgToFile(
    `<defs><linearGradient id="wall" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f4e7d7"/><stop offset="1" stop-color="#e8d3ba"/></linearGradient>
       <linearGradient id="desk" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#a7774f"/><stop offset="1" stop-color="#7a5134"/></linearGradient></defs>
     <rect width="1600" height="1000" fill="url(#wall)"/>
     <rect y="700" width="1600" height="300" fill="url(#desk)"/>
     <rect x="1080" y="300" width="380" height="260" rx="14" fill="#2d3137"/><rect x="1100" y="320" width="340" height="200" rx="6" fill="#6f8fb3"/>
     <rect x="1250" y="560" width="40" height="140" fill="#3a3a3a"/>
     <circle cx="230" cy="620" r="70" fill="#5f8a5a"/><rect x="200" y="620" width="60" height="85" rx="8" fill="#c96f4a"/>
     <g transform="translate(330 120) scale(0.62)">${hp}</g>`,
    1600, 1000, path.join(dir, 'lifestyle.jpg'),
  );
  // Folded: a smaller, rotated variant on a cool background, as WebP (format coverage).
  await svgToFile(
    `<rect width="1000" height="1250" fill="#dde4ea"/><g transform="translate(500 640) rotate(-18) scale(0.7) translate(-600 -560)">${hp}</g>`,
    1000, 1250, path.join(dir, 'folded.webp'), 'webp',
  );
}

function phone(screen: string, accent: string) {
  return `
  <defs><filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="20"/></filter></defs>
  <rect x="110" y="70" width="560" height="1140" rx="70" fill="#000" opacity="0.25" filter="url(#sh)"/>
  <rect x="100" y="50" width="560" height="1140" rx="70" fill="#111"/>
  <rect x="122" y="72" width="516" height="1096" rx="52" fill="#ffffff"/>
  <rect x="300" y="88" width="160" height="30" rx="15" fill="#111"/>
  <g transform="translate(122 140)">${screen}</g>
  <rect x="122" y="1090" width="516" height="78" fill="#f6f7f9"/>
  ${[0, 1, 2, 3].map((i) => `<circle cx="${190 + i * 128}" cy="1128" r="14" fill="${i === 0 ? accent : '#c5cad3'}"/>`).join('')}`;
}

async function app() {
  const dir = path.join(root, 'app-demo', 'assets');
  const accent = '#2f7d5b';
  const row = (y: number, w: number, done: boolean) =>
    `<rect x="28" y="${y}" width="460" height="92" rx="18" fill="#f3f6f4"/>
     <circle cx="72" cy="${y + 46}" r="18" fill="${done ? accent : 'none'}" stroke="${accent}" stroke-width="4"/>
     <rect x="108" y="${y + 28}" width="${w}" height="16" rx="8" fill="#2a2f35" opacity="${done ? 0.35 : 0.85}"/>
     <rect x="108" y="${y + 54}" width="${w * 0.6}" height="12" rx="6" fill="#8a94a0" opacity="0.6"/>`;
  const s1 = `<rect x="28" y="20" width="300" height="40" rx="10" fill="${accent}"/><rect x="28" y="80" width="200" height="18" rx="9" fill="#9aa3ad"/>
    ${[0, 1, 2, 3, 4, 5].map((i) => row(130 + i * 112, 220 + ((i * 53) % 120), i < 2)).join('')}
    <circle cx="430" cy="860" r="42" fill="${accent}"/><rect x="408" y="856" width="44" height="8" rx="4" fill="#fff"/><rect x="426" y="838" width="8" height="44" rx="4" fill="#fff"/>`;
  const bars = [120, 260, 180, 320, 240, 380, 300].map((h, i) => `<rect x="${50 + i * 62}" y="${560 - h}" width="40" height="${h}" rx="10" fill="${i === 5 ? accent : '#b9d8c9'}"/>`).join('');
  const s2 = `<rect x="28" y="20" width="260" height="40" rx="10" fill="#2a2f35"/><rect x="28" y="100" width="460" height="500" rx="24" fill="#f3f6f4"/>${bars}
    <rect x="28" y="640" width="220" height="150" rx="20" fill="${accent}"/><rect x="268" y="640" width="220" height="150" rx="20" fill="#e3efe8"/>
    <rect x="52" y="680" width="120" height="28" rx="8" fill="#fff"/><rect x="292" y="680" width="120" height="28" rx="8" fill="${accent}" opacity="0.6"/>`;
  const s3 = `<rect x="28" y="20" width="320" height="40" rx="10" fill="#2a2f35"/>
    ${[0, 1, 2, 3].map((i) => `<rect x="28" y="${110 + i * 150}" width="460" height="126" rx="20" fill="#f3f6f4"/><rect x="380" y="${148 + i * 150}" width="84" height="48" rx="24" fill="${i % 2 ? '#c5cad3' : accent}"/><circle cx="${i % 2 ? 404 : 440}" cy="${172 + i * 150}" r="18" fill="#fff"/><rect x="56" y="${150 + i * 150}" width="240" height="18" rx="9" fill="#2a2f35" opacity="0.85"/><rect x="56" y="${182 + i * 150}" width="160" height="12" rx="6" fill="#8a94a0"/>`).join('')}`;
  for (const [i, s] of [s1, s2, s3].entries()) {
    await svgToFile(`<rect width="760" height="1260" fill="#e8eef0"/>${phone(s, accent)}`, 760, 1260, path.join(dir, `screen-${i + 1}.png`), 'png');
  }
}

async function edu() {
  const dir = path.join(root, 'edu-demo', 'assets');
  // Water cycle diagram: sun, sea, cloud, rain, mountain, arrows.
  const arrow = (d: string) => `<path d="${d}" stroke="#1f5f8b" stroke-width="10" fill="none" stroke-linecap="round" marker-end="url(#ah)"/>`;
  await svgToFile(
    `<defs><marker id="ah" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#1f5f8b"/></marker>
       <linearGradient id="sky" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#cfe8f7"/><stop offset="1" stop-color="#f4fbff"/></linearGradient></defs>
     <rect width="1200" height="1200" fill="url(#sky)"/>
     <circle cx="200" cy="200" r="90" fill="#f6c343"/>
     <path d="M 0 900 Q 300 860 600 900 T 1200 900 V 1200 H 0 Z" fill="#3c8dbc"/>
     <path d="M 700 900 L 920 520 L 1200 900 Z" fill="#6c8a5a"/><path d="M 860 620 L 920 520 L 980 620 Z" fill="#ffffff"/>
     <g fill="#ffffff" stroke="#b9c9d6" stroke-width="4"><circle cx="620" cy="260" r="80"/><circle cx="720" cy="240" r="100"/><circle cx="820" cy="270" r="80"/><rect x="560" y="260" width="320" height="80" rx="40"/></g>
     ${[0, 1, 2, 3, 4].map((i) => `<line x1="${640 + i * 40}" y1="370" x2="${620 + i * 40}" y2="450" stroke="#3c8dbc" stroke-width="8" stroke-linecap="round"/>`).join('')}
     ${arrow('M 300 860 C 320 700 420 420 540 330')}
     ${arrow('M 900 330 C 1000 380 1040 450 1020 520')}
     ${arrow('M 760 880 C 680 900 560 900 470 890')}`,
    1200, 1200, path.join(dir, 'water-cycle.png'), 'png',
  );
  await svgToFile(
    `<rect width="1200" height="1200" fill="#eef6fb"/><path d="M 0 700 Q 300 640 600 700 T 1200 700 V 1200 H 0 Z" fill="#3c8dbc"/>
     ${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M ${200 + i * 150} 640 q -20 -60 0 -120 q 20 -60 0 -120" stroke="#9ccbe6" stroke-width="12" fill="none" stroke-linecap="round" opacity="0.8"/>`).join('')}
     <circle cx="1000" cy="180" r="100" fill="#f6c343"/>`,
    1200, 1200, path.join(dir, 'evaporation.png'), 'png',
  );
}

await product();
await app();
await edu();
console.log('fixtures written to', root);
