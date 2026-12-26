/**
 * Turns the master logo into the site assets.
 *
 * Run: node scripts/logo-assets.mjs
 *
 * The master (public/sotto-logo.png) is a dark rounded square drawn on white.
 * The white outside the square is made transparent so the mark sits cleanly on
 * the dark header and on light pages. Outputs:
 *   public/sotto-mark.png   brand mark used in the nav, footer, auth, dashboard
 *   app/icon.png            site icon / browser tab icon (Next.js picks this up)
 *   app/apple-icon.png      iOS home screen icon
 */
import sharp from "sharp";

const SRC = "public/sotto-logo.png";
const CUTOFF = 232; // pixels brighter than this on every channel are white background

const { data, info } = await sharp(SRC)
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });

for (let i = 0; i < data.length; i += info.channels) {
  if (data[i] > CUTOFF && data[i + 1] > CUTOFF && data[i + 2] > CUTOFF) {
    data[i + 3] = 0;
  }
}

const cleaned = sharp(data, {
  raw: { width: info.width, height: info.height, channels: info.channels },
});

const outputs = [
  ["public/sotto-mark.png", 256],
  ["app/icon.png", 512],
  ["app/apple-icon.png", 180],
];

for (const [path, size] of outputs) {
  await cleaned.clone().resize(size, size).png({ compressionLevel: 9 }).toFile(path);
  console.log("wrote", path, `${size}x${size}`);
}
