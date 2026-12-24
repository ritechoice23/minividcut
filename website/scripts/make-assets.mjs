// One-off: turns the repo's PNG screenshots into small WebP files and builds the
// social preview image. Re-run only when the source images change.
import sharp from "sharp";
import { mkdirSync } from "node:fs";

const docs = "../docs";
mkdirSync("public/images", { recursive: true });

const shots = [
  ["thumbnail.png", "editor.webp", 1800],
  ["screenshots/review-ai-edit.png", "review-ai-edit.webp", 1600],
  ["screenshots/record.png", "record.webp", 1600],
  ["screenshots/find-clips.png", "find-clips.webp", 1600],
  ["screenshots/caption-style.png", "caption-style.webp", 1600],
];
for (const [src, out, width] of shots) {
  const info = await sharp(`${docs}/${src}`).resize({ width, withoutEnlargement: true }).webp({ quality: 82 }).toFile(`public/images/${out}`);
  console.log(out, info.width + "x" + info.height, Math.round(info.size / 1024) + "KB");
}

await sharp(`${docs}/app-icon.png`).resize(512, 512).png().toFile("public/icon.png");
await sharp(`${docs}/app-icon.png`).resize(180, 180).png().toFile("public/apple-icon.png");
await sharp(`${docs}/app-icon.png`).resize(192, 192).png().toFile("public/icon-192.png");

// Social preview 1200x630
const shot = await sharp(`${docs}/thumbnail.png`).resize({ width: 960 }).png().toBuffer();
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
<rect width="1200" height="630" fill="#0d0d0c"/>
<rect x="60" y="64" width="56" height="56" rx="14" fill="#cefa72"/>
<g stroke="#101010" stroke-width="5" stroke-linecap="round" fill="none"><circle cx="82" cy="84" r="7"/><circle cx="82" cy="102" r="7"/><path d="M88 89 L104 75 M88 97 L104 111 M92 93 L104 93" /></g>
<text x="132" y="104" font-family="Georgia, serif" font-size="34" fill="#ece9e2">MiniVidCut</text>
<text x="60" y="220" font-family="Georgia, serif" font-size="60" fill="#ece9e2">The smartest way</text>
<text x="60" y="292" font-family="Georgia, serif" font-size="60" fill="#ece9e2">to work on video,</text>
<text x="60" y="364" font-family="Georgia, serif" font-size="60" font-style="italic" fill="#cefa72">with or without AI.</text>
<text x="60" y="436" font-family="Arial, sans-serif" font-size="28" fill="#a8a59c">Free AI video editor</text>
<text x="60" y="474" font-family="Arial, sans-serif" font-size="28" fill="#a8a59c">for Windows, macOS and Linux.</text>
<text x="60" y="560" font-family="Arial, sans-serif" font-size="24" fill="#cefa72">Download free</text>
</svg>`;
await sharp(Buffer.from(svg))
  .composite([{ input: shot, left: 640, top: 130 }])
  .png().toFile("public/og.png");
console.log("done");
