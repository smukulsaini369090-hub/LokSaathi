import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const OUT_DIR = "public/icons";
fs.mkdirSync(OUT_DIR, { recursive: true });

const svgBuffer = fs.readFileSync(path.join("public", "icon.svg"));

const maskableSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="512" height="512" fill="none">
  <defs>
    <linearGradient id="lokMaskBg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#2563EB"/>
      <stop offset="100%" stop-color="#1E3A8A"/>
    </linearGradient>
    <linearGradient id="lokMaskSaffron" x1="27" y1="15" x2="37" y2="27" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FDBA74"/>
      <stop offset="100%" stop-color="#F97316"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="64" height="64" fill="url(#lokMaskBg)"/>
  <g transform="translate(32 32) scale(0.76) translate(-32 -32)">
    <circle cx="32" cy="32" r="21.5" stroke="#FB923C" stroke-width="2" stroke-dasharray="2.6 3.0287" stroke-linecap="round"/>
    <circle cx="32" cy="21" r="5.8" fill="url(#lokMaskSaffron)"/>
    <path d="M19 30.2c0-2 1.8-3.3 3.7-2.6l9.3 3.5 9.3-3.5c1.9-.7 3.7.6 3.7 2.6v9.8c0 1.4-.9 2.6-2.2 3.1l-9.6 3.8a3.2 3.2 0 0 1-2.4 0l-9.6-3.8A3.3 3.3 0 0 1 19 40v-9.8z" fill="#FFFFFF"/>
    <line x1="32" y1="31.5" x2="32" y2="44.8" stroke="#1D4ED8" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M24 48.2c2.5 1.2 5.2 1.8 8 1.8s5.5-.6 8-1.8" stroke="#34D399" stroke-width="2.6" stroke-linecap="round"/>
  </g>
</svg>
`;

async function generate() {
  const sized512 = Buffer.from(
    svgBuffer.toString("utf8").replace("<svg ", '<svg width="512" height="512" '),
    "utf8"
  );
  await sharp(sized512).resize(512, 512).png().toFile(path.join(OUT_DIR, "icon-512.png"));
  await sharp(sized512).resize(192, 192).png().toFile(path.join(OUT_DIR, "icon-192.png"));
  await sharp(sized512).resize(180, 180).png().toFile(path.join(OUT_DIR, "apple-touch-icon.png"));
  await sharp(sized512).resize(180, 180).png().toFile(path.join("public", "apple-touch-icon.png"));
  await sharp(Buffer.from(maskableSvg, "utf8"))
    .resize(512, 512)
    .png()
    .toFile(path.join(OUT_DIR, "icon-512-maskable.png"));
  console.log("Generated all LokSaathi vector PWA icons cleanly.");
}

generate();
