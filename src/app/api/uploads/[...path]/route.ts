import {
    findUploadedFilePath,
    relativeUploadPathFromUrl,
} from "@/lib/upload-file.server";
import { toPublicUploadPath } from "@/lib/upload-url";
import { createReadStream, type ReadStream } from "fs";
import { mkdir, readFile, rename, stat, writeFile } from "fs/promises";
import path from "path";
import sharp from "sharp";

/**
 * Miniatures pour les murs (grilles) : `?w=240|360|480|720`.
 * Une case de grille n'a pas besoin de la photo 1080 px : télécharger et
 * décoder 4 à 10× moins de pixels rend le défilement fluide. Générée une
 * fois, gardée sur disque (.thumbs/<w>/), servie en WebP immuable.
 */
const THUMB_WIDTHS = new Set([240, 360, 480, 720]);
const THUMB_SOURCE = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);

async function thumbResponse(filePath: string, width: number) {
  const dir = path.join(path.dirname(filePath), ".thumbs", String(width));
  const out = path.join(dir, `${path.basename(filePath)}.webp`);
  let body: Buffer;
  try {
    body = await readFile(/*turbopackIgnore: true*/ out);
  } catch {
    body = await sharp(filePath, { failOn: "none" })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 72 })
      .toBuffer();
    // Écriture atomique : deux requêtes simultanées ne lisent jamais un
    // fichier à moitié écrit.
    const tmp = `${out}.${process.pid}.${Date.now()}.tmp`;
    await mkdir(dir, { recursive: true })
      .then(() => writeFile(tmp, body))
      .then(() => rename(tmp, out))
      .catch(() => undefined);
  }
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(body.length),
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Disposition": "inline",
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
}

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/x-m4v",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".3gp": "video/3gpp",
  ".ogv": "video/ogg",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
  ".wmv": "video/x-ms-wmv",
  // Vidéos longues (HLS)
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
};

function contentTypeFor(filePath: string): string {
  const extension = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

function parseByteRange(header: string | null, size: number) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return "invalid" as const;
  const hasStart = match[1] !== "";
  const hasEnd = match[2] !== "";
  if (!hasStart && !hasEnd) return "invalid" as const;
  let start: number;
  let end: number;
  if (!hasStart) {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid" as const;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = hasEnd ? Number(match[2]) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end))
    return "invalid" as const;
  if (start >= size || start < 0 || end < start) return "invalid" as const;
  return { start, end: Math.min(end, size - 1) };
}

/**
 * Évite ERR_INVALID_STATE (Controller already closed) quand le player
 * annule un range précédent (seek / abort).
 */
function fileStreamToWeb(
  nodeStream: ReadStream,
  signal?: AbortSignal | null,
): ReadableStream<Uint8Array> {
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    nodeStream.removeAllListeners("data");
    nodeStream.removeAllListeners("end");
    nodeStream.removeAllListeners("error");
    if (!nodeStream.destroyed) {
      nodeStream.destroy();
    }
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const onAbort = () => {
        try {
          controller.close();
        } catch {
          /* déjà fermé */
        }
        stop();
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });

      nodeStream.on("data", (chunk: Buffer | string) => {
        if (stopped) return;
        try {
          const bytes =
            typeof chunk === "string"
              ? new TextEncoder().encode(chunk)
              : new Uint8Array(chunk);
          controller.enqueue(bytes);
          if (controller.desiredSize !== null && controller.desiredSize <= 0) {
            nodeStream.pause();
          }
        } catch {
          stop();
        }
      });

      nodeStream.on("end", () => {
        if (stopped) return;
        try {
          controller.close();
        } catch {
          /* déjà fermé */
        }
        stop();
      });

      nodeStream.on("error", (err) => {
        if (stopped) return;
        try {
          controller.error(err);
        } catch {
          /* déjà fermé */
        }
        stop();
      });
    },
    pull() {
      if (!stopped && nodeStream.isPaused()) nodeStream.resume();
    },
    cancel() {
      stop();
    },
  });
}

async function fileResponse(
  relativePath: string | null,
  includeBody: boolean,
  rangeHeader: string | null,
  signal?: AbortSignal | null,
  thumbWidth?: number | null,
): Promise<Response> {
  if (!relativePath) {
    return Response.json({ error: "Nom de fichier invalide" }, { status: 400 });
  }

  const filePath = await findUploadedFilePath(relativePath);
  if (!filePath) {
    return Response.json({ error: "Fichier introuvable" }, { status: 404 });
  }

  if (
    includeBody &&
    thumbWidth &&
    THUMB_WIDTHS.has(thumbWidth) &&
    THUMB_SOURCE.has(path.extname(filePath).toLowerCase())
  ) {
    try {
      return await thumbResponse(filePath, thumbWidth);
    } catch {
      // Image illisible par sharp : on sert l'original.
    }
  }

  const fileStat = await stat(/*turbopackIgnore: true*/ filePath);
  const size = fileStat.size;
  const type = contentTypeFor(filePath);
  const range = parseByteRange(rangeHeader, size);

  if (range === "invalid") {
    return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${size}`,
        "Accept-Ranges": "bytes",
      },
    });
  }

  const start = range?.start ?? 0;
  const end = range?.end ?? Math.max(0, size - 1);
  const length = size === 0 ? 0 : end - start + 1;
  const partial = Boolean(range) && size > 0;

  const headers = new Headers({
    "Content-Type": type,
    "Content-Length": String(length),
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Disposition": "inline",
    "Access-Control-Allow-Origin": "*",
    "Cross-Origin-Resource-Policy": "cross-origin",
  });
  if (partial) {
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }

  if (!includeBody || size === 0) {
    return new Response(null, {
      status: partial ? 206 : 200,
      headers,
    });
  }

  const nodeStream = createReadStream(/*turbopackIgnore: true*/ filePath, {
    start,
    end,
  });
  const body = fileStreamToWeb(nodeStream, signal);
  return new Response(body, {
    status: partial ? 206 : 200,
    headers,
  });
}

/**
 * Segments d'URL → nom de fichier sur disque. Les fichiers importés gardent
 * leur nom d'origine (« WhatsApp Image … (1).jpeg ») et sont référencés en
 * base sous forme encodée (%20, %28…) : on décode si la rewrite ne l'a pas fait.
 */
function decodeSegments(segments: string[] | undefined): string {
  return (segments ?? [])
    .map((segment) => {
      if (!/%[0-9A-Fa-f]{2}/.test(segment)) return segment;
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await ctx.params;
  const relativePath = relativeUploadPathFromUrl(
    toPublicUploadPath(decodeSegments(segments)),
  );
  const w = Number(new URL(request.url).searchParams.get("w"));
  return fileResponse(
    relativePath,
    true,
    request.headers.get("range"),
    request.signal,
    Number.isFinite(w) ? w : null,
  );
}

export async function HEAD(
  request: Request,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await ctx.params;
  const relativePath = relativeUploadPathFromUrl(
    toPublicUploadPath(decodeSegments(segments)),
  );
  return fileResponse(
    relativePath,
    false,
    request.headers.get("range"),
    request.signal,
  );
}
