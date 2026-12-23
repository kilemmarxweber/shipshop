/**
 * Réparation des photos produit envoyées avec des bandes sombres incrustées
 * (envoi du 26/11/2026 au correctif : chaque photo était posée dans un cadre
 * 1080×1920 sur fond #0E0E14). Les bandes sont retirées pour retrouver la
 * photo d'origine : l'affichage la remet en plein écran comme avant.
 *
 *   pnpm exec tsx scripts/photos-unletterbox.mts            (affiche seulement)
 *   pnpm exec tsx scripts/photos-unletterbox.mts --apply    (enregistre)
 *   --since 2026-11-20   articles modifiés depuis cette date (défaut)
 *
 * - seules les bandes exactement de la couleur du cadre, de même taille des
 *   deux côtés (photo centrée), sont retirées : une vraie photo sombre n'est
 *   pas touchée ;
 * - la photo réparée est un NOUVEAU fichier ; l'ancien n'est pas supprimé ;
 * - un article avec une vidéo faite à partir des photos : vidéo refaite
 *   (le worker média doit tourner).
 * Base distante refusée sans --prod-ok (accord du propriétaire requis).
 */
import "dotenv/config";
import path from "path";
import sharp from "sharp";

import { isVideoUrl } from "../src/lib/media";
import { prisma } from "../src/lib/prisma";
import { applyProductMontage, storedMontageInput } from "../src/lib/product-video/product.server";
import { findUploadedFilePath, relativeUploadPathFromUrl, writeUploadBuffer } from "../src/lib/upload-file.server";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const sinceArg = args[args.indexOf("--since") + 1];
const since = new Date(args.includes("--since") && sinceArg ? sinceArg : "2026-11-20");

const BAND = [14, 14, 20] as const;
/** Écart toléré (compression JPEG) et part de pixels « fond » par ligne. */
const TOLERANCE = 12;
const ROW_SHARE = 0.995;
const MIN_BAND = 16;
const SYMMETRY = 8;

function isBandPixel(data: Buffer, i: number) {
  return (
    Math.abs(data[i]! - BAND[0]) <= TOLERANCE &&
    Math.abs(data[i + 1]! - BAND[1]) <= TOLERANCE &&
    Math.abs(data[i + 2]! - BAND[2]) <= TOLERANCE
  );
}

/** Bandes du cadre : haut/bas et gauche/droite (0 si aucune). */
export async function detectBands(file: string) {
  const { data, info } = await sharp(file, { failOn: "none" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const rowIsBand = (y: number) => {
    let hits = 0;
    for (let x = 0; x < width; x += 1) if (isBandPixel(data, (y * width + x) * channels)) hits += 1;
    return hits >= width * ROW_SHARE;
  };
  const colIsBand = (x: number) => {
    let hits = 0;
    for (let y = 0; y < height; y += 1) if (isBandPixel(data, (y * width + x) * channels)) hits += 1;
    return hits >= height * ROW_SHARE;
  };
  let top = 0;
  while (top < height / 2 && rowIsBand(top)) top += 1;
  let bottom = 0;
  while (bottom < height / 2 && rowIsBand(height - 1 - bottom)) bottom += 1;
  let left = 0;
  while (left < width / 2 && colIsBand(left)) left += 1;
  let right = 0;
  while (right < width / 2 && colIsBand(width - 1 - right)) right += 1;
  const vertical = top >= MIN_BAND && bottom >= MIN_BAND && Math.abs(top - bottom) <= SYMMETRY;
  const horizontal = left >= MIN_BAND && right >= MIN_BAND && Math.abs(left - right) <= SYMMETRY;
  return {
    width,
    height,
    top: vertical ? top : 0,
    bottom: vertical ? bottom : 0,
    left: horizontal ? left : 0,
    right: horizontal ? right : 0,
  };
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|127\.0\.0\.1/.test(url) && !args.includes("--prod-ok")) {
    throw new Error("Base distante : ajoute --prod-ok seulement avec l'accord du propriétaire");
  }
  const products = await prisma.product.findMany({
    where: { updatedAt: { gte: since } },
    select: {
      id: true,
      title: true,
      shopId: true,
      priceCents: true,
      currency: true,
      promoPercent: true,
      images: true,
      soundtrackId: true,
      soundtrackStartMs: true,
      montage: true,
      shop: { select: { name: true, ownerUserId: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  let fixedPhotos = 0;
  let fixedProducts = 0;
  let videos = 0;
  for (const product of products) {
    const images = [...product.images];
    let changed = false;
    for (const [i, image] of images.entries()) {
      if (isVideoUrl(image)) continue;
      const rel = relativeUploadPathFromUrl(image);
      const file = rel ? await findUploadedFilePath(rel) : null;
      if (!file || !/\.jpe?g$/i.test(file)) continue;
      const meta = await sharp(file).metadata();
      // Seules les photos posées dans le cadre 1080×1920.
      if (meta.width !== 1080 || meta.height !== 1920) continue;
      const bands = await detectBands(file);
      if (!bands.top && !bands.left) continue;
      // 2 px de marge : la ligne de jonction compressée part aussi.
      const top = bands.top ? bands.top + 2 : 0;
      const bottom = bands.bottom ? bands.bottom + 2 : 0;
      const left = bands.left ? bands.left + 2 : 0;
      const right = bands.right ? bands.right + 2 : 0;
      const width = bands.width - left - right;
      const height = bands.height - top - bottom;
      console.log(
        `${product.title.slice(0, 32).padEnd(32)} ${path.basename(file)} : bandes ${bands.top}/${bands.bottom} haut-bas, ${bands.left}/${bands.right} côtés → ${width}×${height}`,
      );
      fixedPhotos += 1;
      if (!apply) continue;
      const buffer = await sharp(file)
        .extract({ left, top, width, height })
        .jpeg({ quality: 88, mozjpeg: true })
        .toBuffer();
      const name = rel!.replace(/\.jpe?g$/i, "") + "-photo.jpg";
      const saved = await writeUploadBuffer(name, buffer);
      images[i] = saved.url;
      changed = true;
    }
    if (!changed) continue;
    fixedProducts += 1;
    await prisma.product.update({ where: { id: product.id }, data: { images } });
    // Vidéo faite à partir des photos : refaite avec les photos réparées.
    const montage = storedMontageInput(product.montage);
    const userId = product.shop.ownerUserId;
    if (montage && userId) {
      const video = await applyProductMontage({
        userId,
        product: { ...product, images },
        shopName: product.shop.name,
        montage,
      });
      if (video) videos += 1;
    }
  }
  console.log(
    `\n${fixedPhotos} photo(s) à bandes dans ${products.length} article(s) relus.` +
      (apply
        ? ` ${fixedProducts} article(s) réparé(s), ${videos} vidéo(s) relancée(s).`
        : " Rien n'est enregistré (ajoute --apply)."),
  );
}

await main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
