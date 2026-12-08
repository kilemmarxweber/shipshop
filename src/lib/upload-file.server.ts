import {
    DEFAULT_UPLOAD_URL,
    getPublicUploadUrl,
    toPublicUploadPath,
} from "@/lib/upload-url";
import { constants as fsConstants } from "fs";
import fs from "fs/promises";
import path from "path";

export const WINDOWS_UPLOAD_DIRECTORY = "C:\\chipshop-uploads";
export const LINUX_UPLOAD_DIRECTORY = "/var/www/chipshop-uploads";

/** Lecture runtime (évite que Next inline UPLOAD_DIR au `next build`). */
function runtimeEnv(name: string): string {
  const bag = process.env as Record<string, string | undefined>;
  return (bag[name] ?? "").trim();
}

function isWindowsDrivePath(value: string) {
  return /^[A-Za-z]:[\\/]/.test(value);
}

function addUniqueDir(dirs: string[], value?: string | null) {
  const trimmed = value?.trim();
  if (!trimmed) return;
  if (process.platform !== "win32" && isWindowsDrivePath(trimmed)) return;
  const resolved = path.resolve(/*turbopackIgnore: true*/ trimmed);
  if (!dirs.includes(resolved)) dirs.push(resolved);
}

export function platformUploadDirectory(): string {
  return process.platform === "win32"
    ? WINDOWS_UPLOAD_DIRECTORY
    : LINUX_UPLOAD_DIRECTORY;
}

/**
 * Dossier physique des photos / vidéos (comme Eteyelo).
 * Windows : C:\chipshop-uploads — Linux : /var/www/chipshop-uploads
 * UPLOAD_DIR surcharge si le chemin est valide pour l’OS.
 */
export function getUploadDirectory(): string {
  const configured = runtimeEnv("UPLOAD_DIR");
  if (configured) {
    if (process.platform === "win32" || !isWindowsDrivePath(configured)) {
      return path.resolve(/*turbopackIgnore: true*/ configured);
    }
  }
  return path.resolve(/*turbopackIgnore: true*/ platformUploadDirectory());
}

export function listUploadDirectories(): string[] {
  const dirs: string[] = [];
  addUniqueDir(dirs, getUploadDirectory());
  if (process.platform === "win32") {
    addUniqueDir(dirs, WINDOWS_UPLOAD_DIRECTORY);
    addUniqueDir(dirs, "C:/chipshop-uploads");
  } else {
    addUniqueDir(dirs, LINUX_UPLOAD_DIRECTORY);
  }
  addUniqueDir(dirs, runtimeEnv("UPLOAD_DIR"));
  return dirs;
}

export function uploadDirectoryError(dir: string, err: unknown): string {
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === "EACCES" || code === "EPERM") {
    return `Impossible d’écrire dans ${dir} (droits insuffisants).`;
  }
  if (code === "ENOSPC") {
    return `Disque plein : impossible d’enregistrer dans ${dir}.`;
  }
  if (code === "ENOENT") {
    return `Dossier d’uploads introuvable (${dir}).`;
  }
  const msg = err instanceof Error ? err.message : "erreur inconnue";
  return `Impossible d’utiliser le dossier d’uploads (${dir}) : ${msg}`;
}

export async function ensureUploadDirectory(): Promise<string> {
  const dir = getUploadDirectory();
  try {
    await fs.mkdir(/*turbopackIgnore: true*/ dir, { recursive: true });
    await fs.access(/*turbopackIgnore: true*/ dir, fsConstants.W_OK);
    return dir;
  } catch (err) {
    throw new Error(uploadDirectoryError(dir, err));
  }
}

function isPathInside(root: string, absolute: string): boolean {
  const resolvedRoot = path.resolve(/*turbopackIgnore: true*/ root);
  const resolvedAbs = path.resolve(/*turbopackIgnore: true*/ absolute);
  const relative = path.relative(resolvedRoot, resolvedAbs);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

export function relativeUploadPathFromUrl(
  url: string | null | undefined,
): string | null {
  const raw = url?.trim().split("?")[0] ?? "";
  if (!raw) return null;

  const publicPrefix = getPublicUploadUrl().replace(/^\/+/, "");
  const defaultPrefix = DEFAULT_UPLOAD_URL.replace(/^\/+/, "");

  let normalized = raw.replace(/\\/g, "/").replace(/^https?:\/\/[^/]+/i, "");
  normalized = normalized.replace(/^\/+/, "");
  for (const prefix of [
    `api/${publicPrefix}`,
    publicPrefix,
    `api/${defaultPrefix}`,
    defaultPrefix,
  ]) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      normalized = normalized.slice(prefix.length).replace(/^\/+/, "");
      break;
    }
  }

  if (!normalized || normalized.includes("..")) return null;

  const segments = normalized.split("/").filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment === "." || segment === ".." || segment.startsWith("."),
    )
  ) {
    return null;
  }

  return segments.join("/");
}

export function resolveUploadAbsolutePath(relativePath: string): string {
  const root = path.resolve(/*turbopackIgnore: true*/ getUploadDirectory());
  const absolute = path.resolve(/*turbopackIgnore: true*/ root, relativePath);
  if (!isPathInside(root, absolute)) {
    throw new Error("Chemin de fichier invalide.");
  }
  return absolute;
}

export async function writeUploadBuffer(fileName: string, buffer: Buffer) {
  const relative = relativeUploadPathFromUrl(fileName) ?? fileName;
  if (!relative || relative.includes("..")) {
    throw new Error("Nom de fichier invalide.");
  }
  const uploadDirectory = await ensureUploadDirectory();
  const filePath = path.join(
    /*turbopackIgnore: true*/ uploadDirectory,
    relative,
  );
  if (!isPathInside(uploadDirectory, filePath)) {
    throw new Error("Chemin de fichier invalide.");
  }
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(filePath), {
    recursive: true,
  });
  await fs.writeFile(/*turbopackIgnore: true*/ filePath, buffer);
  const stored = relative.replace(/\\/g, "/");
  return { fileName: stored, url: toPublicUploadPath(stored) };
}

export async function findUploadedFilePath(
  relativePath: string,
): Promise<string | null> {
  for (const directory of listUploadDirectories()) {
    const absolute = path.resolve(
      /*turbopackIgnore: true*/ directory,
      relativePath,
    );
    if (!isPathInside(directory, absolute)) continue;
    try {
      const fileStat = await fs.stat(/*turbopackIgnore: true*/ absolute);
      if (fileStat.isFile()) return absolute;
    } catch {
      // essayer le dossier suivant
    }
  }
  return null;
}

/** Taille max reçue par l’API (brut avant compression serveur). */
export const MEDIA_MAX_BYTES = 100 * 1024 * 1024;

const IMAGE_EXT = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".avif",
  ".heic",
  ".heif",
  ".bmp",
  ".tif",
  ".tiff",
]);
const VIDEO_EXT = new Set([
  ".mp4",
  ".webm",
  ".mov",
  ".m4v",
  ".mkv",
  ".avi",
  ".3gp",
  ".ogv",
  ".mpeg",
  ".mpg",
  ".wmv",
  ".flv",
]);

export function detectMediaKind(
  file: { name?: string; type?: string },
  buffer?: Buffer,
): "image" | "video" | null {
  const mime = (file.type ?? "").toLowerCase();
  // Caméra mobile : type souvent vide ou application/octet-stream.
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  const ext = path.extname(file.name ?? "").toLowerCase();
  if (IMAGE_EXT.has(ext)) return "image";
  if (VIDEO_EXT.has(ext)) return "video";
  if (buffer && buffer.length >= 12) {
    if (buffer[0] === 0xff && buffer[1] === 0xd8) return "image";
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return "image";
    }
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
      return "image";
    }
    if (buffer.slice(0, 4).toString("ascii") === "RIFF") return "image";
    const brand = buffer.slice(4, 8).toString("ascii");
    if (brand === "ftyp") {
      const iso = buffer.slice(8, 12).toString("ascii").toLowerCase();
      if (
        iso.startsWith("heic") ||
        iso.startsWith("heif") ||
        iso.startsWith("mif1")
      ) {
        return "image";
      }
      return "video";
    }
  }
  return null;
}

export function extForMedia(
  file: { name?: string; type?: string },
  kind: "image" | "video",
): string {
  const fromName = path.extname(file.name ?? "").toLowerCase();
  if (fromName && (IMAGE_EXT.has(fromName) || VIDEO_EXT.has(fromName))) {
    return fromName.slice(1);
  }
  if (kind === "video") {
    if (file.type?.includes("webm")) return "webm";
    if (file.type?.includes("quicktime") || file.type?.includes("mov")) {
      return "mov";
    }
    if (file.type?.includes("matroska") || file.type?.includes("x-matroska")) {
      return "mkv";
    }
    return "mp4";
  }
  if (file.type?.includes("png")) return "png";
  if (file.type?.includes("webp")) return "webp";
  if (file.type?.includes("gif")) return "gif";
  if (file.type?.includes("avif")) return "avif";
  return "jpg";
}

/** Supprime un fichier d’upload local (fond live temporaire, etc.). No-op si absent. */
export async function deleteUploadByPublicUrl(
  url: string | null | undefined,
): Promise<boolean> {
  const relative = relativeUploadPathFromUrl(url);
  if (!relative) return false;
  const absolute = await findUploadedFilePath(relative);
  if (!absolute) return false;
  try {
    await fs.unlink(/*turbopackIgnore: true*/ absolute);
    return true;
  } catch {
    return false;
  }
}

/** Média produit accepté : fichier uploadé chez nous (ou image de démo picsum). */
export function isAllowedProductMediaUrl(url: string) {
  return Boolean(relativeUploadPathFromUrl(url)) || url.includes("picsum.photos");
}
