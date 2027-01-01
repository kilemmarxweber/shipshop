/**
 * Fabrique toutes les images du logo Kuetu Shop (site et app mobile) à partir
 * de `public/kuetu-shop-logo.svg` et `public/kuetu-shop-logo-nom.svg`.
 *
 *   node scripts/make-brand-assets.mjs            → site
 *   node scripts/make-brand-assets.mjs ../ShipShop → site et app
 *
 * La mascotte renard (`fox-emoji.jpg`) n'est pas le logo : elle n'est pas touchée.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (app && !existsSync(path.join(app, "app.json"))) throw new Error(`App introuvable : ${app}`);

const symbol = readFileSync(path.join(web, "public/kuetu-shop-logo.svg"), "utf8");
const lockup = readFileSync(path.join(web, "public/kuetu-shop-logo-nom.svg"), "utf8");
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

/** Silhouette blanche, sac évidé : icône de notification et icône à thème d'Android. */
const [house, bag, smile] = [...symbol.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
const [box] = symbol.match(/viewBox="[^"]+"/);
const silhouette =
  `<svg xmlns="http://www.w3.org/2000/svg" ${box}>` +
  `<path fill="#fff" fill-rule="evenodd" d="${house}${bag}"/><path fill="#fff" d="${smile}"/></svg>`;

/** `fill` : part de l'image occupée par le dessin. */
async function draw(svg, { width, height = width, fill, background = CLEAR }) {
  const art = await sharp(Buffer.from(svg), { density: 300 })
    .resize(Math.round(width * fill), Math.round(height * fill), { fit: "contain", background: CLEAR })
    .png()
    .toBuffer();
  return sharp({ create: { width, height, channels: 4, background } }).composite([{ input: art }]);
}

async function png(file, svg, options) {
  const image = await draw(svg, options);
  // Fond plein : pas de couche alpha (exigé par l'App Store).
  const flat = options.background ? sharp(await image.png().toBuffer()).removeAlpha() : image;
  mkdirSync(path.dirname(file), { recursive: true });
  await flat.png({ compressionLevel: 9 }).toFile(file);
}

async function jpg(file, svg, options) {
  const image = await (await draw(svg, { ...options, background: WHITE })).png().toBuffer();
  await sharp(image).removeAlpha().jpeg({ quality: 92 }).toFile(file);
}

/** Favicon : plusieurs tailles, chacune en PNG dans le fichier .ico. */
async function ico(files, svg) {
  const sizes = [16, 32, 48, 64];
  const images = await Promise.all(
    sizes.map(async (width) => (await draw(svg, { width, fill: 1 })).png().toBuffer()),
  );
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  images.forEach((data, i) => {
    const at = 6 + 16 * i;
    head[at] = sizes[i];
    head[at + 1] = sizes[i];
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  for (const file of files) writeFileSync(file, Buffer.concat([head, ...images]));
}

const pub = (name) => path.join(web, "public", name);
await png(pub("kuetu-shop-logo.png"), symbol, { width: 256, fill: 1 });
// Anciennes adresses : encore citées par des liens externes ou APP_LOGO_URL.
await png(pub("shipshop-fox.png"), symbol, { width: 256, fill: 1 });
await png(pub("kwetu-shop-logo.png"), symbol, { width: 256, fill: 1 });
await png(pub("shipshop-logo.png"), symbol, { width: 512, fill: 1 });
await png(pub("icon.png"), symbol, { width: 256, fill: 1 });
await png(path.join(web, "src/app/icon.png"), symbol, { width: 256, fill: 1 });
await png(pub("icon-32.png"), symbol, { width: 32, fill: 1 });
await png(pub("icon-192.png"), symbol, { width: 192, fill: 0.72, background: WHITE });
await png(pub("apple-touch-icon.png"), symbol, { width: 180, fill: 0.72, background: WHITE });
await ico([pub("favicon.ico"), path.join(web, "src/app/favicon.ico")], symbol);
await (await draw(symbol, { width: 600, fill: 0.78 })).webp({ quality: 92 }).toFile(pub("splash-icon.webp"));
await png(pub("tiktok-app-icon-1024.png"), symbol, { width: 1024, fill: 0.68, background: WHITE });
await jpg(pub("tiktok-app-icon-1024.jpg"), symbol, { width: 1024, fill: 0.68 });
await jpg(pub("tiktok-icon-small.jpg"), symbol, { width: 1024, fill: 0.68 });

if (app) {
  const img = (name) => path.join(app, "assets/images", name);
  await png(img("kuetu-shop-logo.png"), symbol, { width: 512, fill: 1 });
  await png(img("icon.png"), symbol, { width: 1024, fill: 0.68, background: WHITE });
  // Android rogne l'icône : le dessin tient dans le cercle toujours visible.
  await png(img("android-icon-foreground.png"), symbol, { width: 1024, fill: 0.52 });
  await png(img("android-icon-background.png"), symbol, { width: 1024, fill: 0.001, background: WHITE });
  await png(img("android-icon-monochrome.png"), silhouette, { width: 1024, fill: 0.52 });
  await png(img("splash-icon.png"), symbol, { width: 1024, fill: 0.78 });
  await png(img("favicon.png"), symbol, { width: 192, fill: 1 });
  await png(img("notification-icon.png"), silhouette, { width: 256, fill: 0.94 });
  // Fiche Google Play : icône et bannière.
  await png(path.join(app, "assets/store/icone-512.png"), symbol, { width: 512, fill: 0.68, background: WHITE });
  await png(path.join(app, "assets/store/banniere-1024x500.png"), lockup, {
    width: 1024,
    height: 500,
    fill: 0.8,
    background: WHITE,
  });
}
console.log(`Logo Kuetu Shop : images du site${app ? " et de l'app" : ""} prêtes`);
