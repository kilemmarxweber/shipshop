/**
 * Téléchargement sûr d'un fichier audio distant (adresse venue d'Openverse
 * ou d'un hébergeur) :
 * - https seulement, port 443, pas d'identifiants dans l'adresse ;
 * - hébergeurs autorisés seulement (liste ci-dessous) ;
 * - l'adresse IP est vérifiée au moment même de la connexion (`lookup`) :
 *   aucune adresse interne du serveur (127.0.0.1, 10.x, 192.168.x, fe80::…),
 *   même si le nom de domaine change d'adresse entre deux requêtes ;
 * - redirections suivies à la main (5 au plus), chacune revérifiée ;
 * - taille et durée plafonnées.
 * Une adresse n'est jamais passée à un shell ni à ffmpeg : seul le fichier
 * téléchargé l'est.
 */
import { lookup as dnsLookup, type LookupAddress } from "dns";
import https from "https";
import net from "net";

/** Hébergeurs de musique libre reconnus (et leurs sous-domaines). */
export const AUDIO_HOSTS = [
  "jamendo.com",
  "freesound.org",
  "wikimedia.org",
  "ccmixter.org",
  "openverse.org",
  "archive.org",
] as const;

const blocked = new net.BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(prefix, bits, "ipv4");
}
for (const [prefix, bits] of [
  ["::", 128],
  ["::1", 128],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(prefix, bits, "ipv6");
}

/** IPv4 cachée dans une IPv6 (::ffff:a.b.c.d, 64:ff9b::a.b.c.d, ::a.b.c.d). */
function embeddedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  const dotted = /^(?:::ffff:|64:ff9b::|::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted) return dotted[1];
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

/** Vrai pour toute adresse non publique (réseau local, boucle, multidiffusion…). */
export function isBlockedAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return blocked.check(ip, "ipv4");
  if (family === 6) {
    const v4 = embeddedIpv4(ip);
    if (v4) return blocked.check(v4, "ipv4");
    return blocked.check(ip, "ipv6");
  }
  return true;
}

function hostAllowed(hostname: string, hosts: readonly string[]) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

/**
 * Vérifie une adresse sans réseau. Lève UnsafeUrlError si elle est refusée.
 */
export function checkAudioUrl(raw: string, hosts: readonly string[] = AUDIO_HOSTS): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Adresse audio invalide");
  }
  if (url.protocol !== "https:") throw new UnsafeUrlError("Adresse audio refusée (https seulement)");
  if (url.username || url.password) throw new UnsafeUrlError("Adresse audio refusée");
  if (url.port && url.port !== "443") throw new UnsafeUrlError("Adresse audio refusée (port)");
  const bare = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) throw new UnsafeUrlError("Adresse audio refusée (adresse IP)");
  if (!hostAllowed(bare, hosts)) {
    throw new UnsafeUrlError(`Hébergeur audio non reconnu (${bare})`);
  }
  return url;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** Résolution DNS qui refuse toute adresse interne (vérifiée à la connexion). */
function guardedLookup(
  hostname: string,
  options: { all?: boolean; family?: number | string } | number | undefined,
  callback: LookupCallback,
) {
  const wantAll = typeof options === "object" && options?.all === true;
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error) {
      callback(error, wantAll ? [] : "", 0);
      return;
    }
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((entry) => isBlockedAddress(entry.address))) {
      const refused = new UnsafeUrlError("Adresse audio refusée (réseau interne)") as NodeJS.ErrnoException;
      refused.code = "EUNSAFEADDR";
      callback(refused, wantAll ? [] : "", 0);
      return;
    }
    if (wantAll) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  });
}

export type SafeFetchOptions = {
  maxBytes: number;
  timeoutMs: number;
  hosts?: readonly string[];
  headers?: Record<string, string>;
  maxRedirects?: number;
};

export type SafeFetchResult = {
  status: number;
  finalUrl: string;
  contentType: string;
  buffer: Buffer;
};

function requestOnce(
  url: URL,
  opts: SafeFetchOptions,
  signal: AbortSignal,
): Promise<{ status: number; location: string | null; contentType: string; buffer: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: "GET",
        headers: { "User-Agent": "ShipShopSoundImport/1.0", ...(opts.headers ?? {}) },
        lookup: guardedLookup as unknown as typeof dnsLookup,
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = typeof res.headers.location === "string" ? res.headers.location : null;
        const contentType = String(res.headers["content-type"] ?? "");
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, location, contentType, buffer: Buffer.alloc(0) });
          return;
        }
        const declared = Number(res.headers["content-length"] ?? 0);
        if (declared > opts.maxBytes) {
          res.destroy();
          reject(new Error("Fichier audio trop lourd"));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > opts.maxBytes) {
            res.destroy();
            reject(new Error("Fichier audio trop lourd"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve({ status, location, contentType, buffer: Buffer.concat(chunks) }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/**
 * GET sûr (voir l'en-tête du fichier). Rend le corps même si le statut
 * n'est pas 2xx : à l'appelant de décider.
 */
export async function safeFetch(raw: string, opts: SafeFetchOptions): Promise<SafeFetchResult> {
  const hosts = opts.hosts ?? AUDIO_HOSTS;
  const signal = AbortSignal.timeout(opts.timeoutMs);
  let url = checkAudioUrl(raw, hosts);
  const maxRedirects = opts.maxRedirects ?? 5;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const res = await requestOnce(url, opts, signal);
    if (res.status >= 300 && res.status < 400) {
      if (!res.location) throw new Error(`Redirection sans adresse (${res.status})`);
      url = checkAudioUrl(new URL(res.location, url).toString(), hosts);
      continue;
    }
    return { status: res.status, finalUrl: url.toString(), contentType: res.contentType, buffer: res.buffer };
  }
  throw new UnsafeUrlError("Trop de redirections");
}

/** JSON d'une API publique connue (Wikimedia, ccMixter, Jamendo, Freesound). */
export async function safeFetchJson<T>(
  raw: string,
  opts: { timeoutMs?: number; hosts?: readonly string[]; headers?: Record<string, string> } = {},
): Promise<T> {
  const res = await safeFetch(raw, {
    maxBytes: 2 * 1024 * 1024,
    timeoutMs: opts.timeoutMs ?? 12_000,
    hosts: opts.hosts,
    headers: { Accept: "application/json", ...(opts.headers ?? {}) },
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Réponse ${res.status}`);
  return JSON.parse(res.buffer.toString("utf8")) as T;
}
