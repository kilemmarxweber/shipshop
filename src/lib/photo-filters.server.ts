/**
 * Filtres photo « beauté » appliqués au contenu réel de l'image (sharp).
 *
 * Chaque filtre est une recette simple : peau lissée (calque flou fondu),
 * éclat (halo lumineux en « screen »), teint (matrice couleur chaude / rosée),
 * ombres relevées (peaux foncées mieux rendues), contraste, saturation,
 * vignette. L'intensité (léger / normal / fort) dose tous les réglages.
 *
 * Pas de détection de visage : les retouches s'appliquent à toute la photo,
 * réglées pour rester naturelles sur la peau comme sur un produit.
 */
import sharp, { type OverlayOptions } from "sharp";

export type PhotoFilterId =
  | "original"
  | "peau-douce"
  | "eclat"
  | "teint-dore"
  | "lumineux"
  | "glamour"
  | "velours"
  | "rose"
  | "studio"
  | "chic"
  | "urbain"
  | "vivid"
  | "cinema"
  | "doux"
  | "noir";

export type FilterIntensity = "leger" | "normal" | "fort";

type Recipe = {
  /** Lissage de la peau (0–1 : part du calque flou). */
  smooth?: number;
  /** Halo lumineux (0–1). */
  glow?: number;
  brightness?: number;
  saturation?: number;
  contrast?: number;
  /** Relève les ombres (0–40, sur 255). */
  lift?: number;
  /** Teint chaud / doré (0–1). */
  warm?: number;
  /** Teint rosé (0–1). */
  rose?: number;
  gray?: boolean;
  vignette?: number;
  /** Netteté produit (contours). */
  crisp?: boolean;
};

export const PHOTO_FILTERS: {
  id: PhotoFilterId;
  label: string;
  hint: string;
  recipe: Recipe;
}[] = [
  { id: "original", label: "Original", hint: "Sans retouche", recipe: {} },
  {
    id: "peau-douce",
    label: "Peau douce",
    hint: "Peau lissée, teint unifié",
    recipe: { smooth: 0.5, brightness: 1.04, warm: 0.3, saturation: 1.02 },
  },
  {
    id: "eclat",
    label: "Éclat",
    hint: "Lumière douce et radieuse",
    recipe: {
      smooth: 0.35,
      glow: 0.28,
      brightness: 1.06,
      saturation: 1.06,
      contrast: 1.03,
    },
  },
  {
    id: "teint-dore",
    label: "Teint doré",
    hint: "Peau chaude, reflets dorés",
    recipe: { warm: 1, saturation: 1.1, smooth: 0.25, brightness: 1.03 },
  },
  {
    id: "lumineux",
    label: "Teint lumineux",
    hint: "Ombres relevées, peau éclatante",
    recipe: {
      lift: 16,
      smooth: 0.3,
      saturation: 1.08,
      warm: 0.4,
      contrast: 1.04,
      glow: 0.12,
    },
  },
  {
    id: "glamour",
    label: "Glamour",
    hint: "Maquillage soirée, regard intense",
    recipe: {
      contrast: 1.1,
      saturation: 1.12,
      rose: 0.6,
      smooth: 0.35,
      vignette: 0.3,
      glow: 0.1,
    },
  },
  {
    id: "velours",
    label: "Velours",
    hint: "Fini mat, élégant et doux",
    recipe: {
      smooth: 0.45,
      saturation: 0.92,
      contrast: 0.96,
      lift: 8,
      warm: 0.3,
    },
  },
  {
    id: "rose",
    label: "Rosé",
    hint: "Joues rosées, teint frais",
    recipe: { rose: 1, brightness: 1.05, smooth: 0.3, glow: 0.15 },
  },
  {
    id: "studio",
    label: "Studio net",
    hint: "Produit net et lumineux",
    recipe: { crisp: true, brightness: 1.04, saturation: 1.06, contrast: 1.04 },
  },
  {
    id: "chic",
    label: "N&B chic",
    hint: "Noir et blanc élégant",
    recipe: { gray: true, contrast: 1.12, vignette: 0.35, smooth: 0.2 },
  },
  // Les « looks » de l'app, rendus ici sur la photo.
  {
    id: "urbain",
    label: "Urbain",
    hint: "Teinte froide et mauve, style ville",
    recipe: { warm: -0.8, rose: 0.6, contrast: 1.05, saturation: 0.95, lift: 6 },
  },
  {
    id: "vivid",
    label: "Vivid",
    hint: "Couleurs vives et contrastées",
    recipe: { saturation: 1.3, contrast: 1.1, brightness: 1.02 },
  },
  {
    id: "cinema",
    label: "Cinéma",
    hint: "Chaud et profond, bords assombris",
    recipe: { warm: 0.7, contrast: 1.14, saturation: 0.9, vignette: 0.35 },
  },
  {
    id: "doux",
    label: "Doux",
    hint: "Clair et tendre, ombres relevées",
    recipe: { lift: 14, warm: 0.35, contrast: 0.92, brightness: 1.05, glow: 0.14 },
  },
  {
    id: "noir",
    label: "Noir",
    hint: "Noir et blanc sombre et marqué",
    recipe: { gray: true, contrast: 1.22, brightness: 0.9, vignette: 0.45 },
  },
];

const INTENSITY: Record<FilterIntensity, number> = {
  leger: 0.6,
  normal: 1,
  fort: 1.4,
};

export function isPhotoFilterId(value: unknown): value is PhotoFilterId {
  return PHOTO_FILTERS.some((f) => f.id === value);
}

export function parseIntensity(value: unknown): FilterIntensity {
  return value === "leger" || value === "fort" ? value : "normal";
}

/** Réglage multiplicatif dosé : 1 + (v − 1) × k. */
const dose = (value: number | undefined, k: number) =>
  value === undefined ? 1 : 1 + (value - 1) * k;

function vignetteSvg(width: number, height: number, strength: number) {
  const opacity = Math.min(0.6, Math.max(0, strength)).toFixed(3);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<defs><radialGradient id="v" cx="50%" cy="50%" r="72%">` +
      `<stop offset="55%" stop-color="#000" stop-opacity="0"/>` +
      `<stop offset="100%" stop-color="#000" stop-opacity="${opacity}"/>` +
      `</radialGradient></defs>` +
      `<rect width="100%" height="100%" fill="url(#v)"/></svg>`,
  );
}

/**
 * Applique un filtre. `maxSide` : taille de sortie (aperçu ~360, final 2048).
 * Renvoie un JPEG.
 */
export async function renderPhotoFilter(
  input: string | Buffer,
  filterId: PhotoFilterId,
  intensity: FilterIntensity,
  maxSide: number,
  quality = 86,
) {
  const k = INTENSITY[intensity];
  const recipe = PHOTO_FILTERS.find((f) => f.id === filterId)?.recipe ?? {};

  // Base orientée (EXIF), redimensionnée, sans transparence.
  const { data: base, info } = await sharp(input)
    .rotate()
    .resize({
      width: maxSide,
      height: maxSide,
      fit: "inside",
      withoutEnlargement: true,
    })
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const side = Math.max(width, height);

  const layers: OverlayOptions[] = [];
  // Peau lissée : copie floue fondue par-dessus (garde les traits).
  if (recipe.smooth) {
    const alpha = Math.min(0.85, recipe.smooth * k);
    const sigma = Math.max(1.2, side / 260);
    const soft = await sharp(base)
      .blur(sigma)
      .ensureAlpha(alpha)
      .png()
      .toBuffer();
    layers.push({ input: soft, blend: "over" });
  }
  // Éclat : halo très flou en « screen ».
  if (recipe.glow) {
    const alpha = Math.min(0.6, recipe.glow * k);
    const halo = await sharp(base)
      .blur(Math.max(3, side / 70))
      .modulate({ brightness: 1.1 })
      .ensureAlpha(alpha)
      .png()
      .toBuffer();
    layers.push({ input: halo, blend: "screen" });
  }

  let img = sharp(base);
  if (layers.length) {
    img = sharp(await img.composite(layers).toBuffer());
  }

  // Teint : matrices couleur dosées.
  const warm = (recipe.warm ?? 0) * k;
  const rose = (recipe.rose ?? 0) * k;
  if (warm || rose) {
    img = img.recomb([
      [1 + 0.06 * warm + 0.05 * rose, 0.02 * rose, 0],
      [0, 1 + 0.01 * warm - 0.02 * rose, 0],
      [0.02 * rose, 0, 1 - 0.08 * warm + 0.02 * rose],
    ]);
  }

  // Contraste + ombres relevées en une seule courbe linéaire.
  const contrast = dose(recipe.contrast, k);
  const lift = (recipe.lift ?? 0) * k;
  if (contrast !== 1 || lift) {
    const a = contrast * (1 - lift / 255);
    const b = 128 * (1 - contrast) * (1 - lift / 255) + lift;
    img = img.linear(a, b);
  }

  const brightness = dose(recipe.brightness, k);
  const saturation = recipe.gray ? 0 : dose(recipe.saturation, k);
  if (brightness !== 1 || saturation !== 1) {
    img = img.modulate({ brightness, saturation });
  }
  if (recipe.gray) img = img.grayscale().toColourspace("srgb");

  if (recipe.crisp) {
    img = img.normalise({ lower: 1, upper: 99 }).sharpen({ sigma: 0.9 });
  } else if (recipe.smooth) {
    // Après lissage : léger piqué pour garder yeux et contours nets.
    img = img.sharpen({ sigma: 0.5 });
  }

  if (recipe.vignette) {
    img = sharp(await img.toBuffer()).composite([
      { input: vignetteSvg(width, height, recipe.vignette * k), blend: "over" },
    ]);
  }

  return img.jpeg({ quality, mozjpeg: true }).toBuffer();
}
