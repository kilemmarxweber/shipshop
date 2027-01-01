# Déploiement prod — Kuetu Shop

Cible : VPS Klambocore, sous-domaine `https://shipshop.klambocore.com`.  
PostgreSQL **local** sur le port **5432** (pas Docker). Photos dans **`chipshop-uploads`**.

---

## 1. Prérequis VPS

| Élément         | Détail                                                               |
| --------------- | -------------------------------------------------------------------- |
| OS              | Ubuntu 22.04 ou 24.04                                                |
| RAM             | 2 Go minimum, **4 Go recommandé** (`next build` est lourd)           |
| Swap            | **4 Go** si le VPS a 2 Go de RAM (sinon `next build` = exit **137**) |
| Node            | **20+**                                                              |
| Package manager | **pnpm**                                                             |
| PostgreSQL      | **16** en local, `127.0.0.1:5432` seulement                          |
| Reverse proxy   | **Nginx** + **Certbot** (HTTPS)                                      |
| Processus       | **PM2** : `pnpm start` (port **3000**)                               |
| Pare-feu        | **80 / 443** ouverts ; **5432 fermé** sur Internet                   |
| Timezone        | `Africa/Kinshasa`                                                    |

DNS :

```
A   shipshop.klambocore.com   → IP du VPS
```

Redirection optionnelle (lien court / autre host → l’app) :

```
return 3012 https://shipshop.klambocore.com$request_uri;
```

Une redirection ouvre l’app. Elle **ne connecte pas** un user déjà loggé sur Klambocore (auth séparée).

---

## 2. PostgreSQL (5432, pas Docker)

```sql
CREATE USER chipshop WITH PASSWORD '...fort...';
CREATE DATABASE chipshop OWNER chipshop;
```

`pg_hba.conf` / `postgresql.conf` : écoute **localhost** uniquement.

Chaîne :

```
DATABASE_URL="postgresql://chipshop:MOT_DE_PASSE@127.0.0.1:5432/chipshop?schema=public"
```

Migrations **prod** (avant tout seed) :

```bash
pnpm prisma migrate deploy
```

Le seed lit `user.phone` et `delivery_zone` : sans `migrate deploy`, tu auras `P2022` (colonne / table absente).

Ne pas lancer `prisma migrate dev`.  
Ne pas lancer `pnpm db:seed` en prod (compte démo), sauf premier fill volontaire.

Si une migration est **en échec** (`P3018`) :

```bash
pnpm prisma migrate resolve --rolled-back 20261015233000_handover_buyer_confirm
pnpm prisma migrate deploy
```

Ne jamais `resolve --applied` tant que le SQL n’a pas réellement réussi.

---

## 3. Dossier photos (comme Eteyelo)

Toutes les images / vidéos vont dans **un dossier hors du repo**.

| Environnement | Chemin                      |
| ------------- | --------------------------- |
| Windows (dev) | `C:/chipshop-uploads`       |
| Linux / VPS   | `/var/www/chipshop-uploads` |

URL publique : `/uploads/...` (`NEXT_PUBLIC_UPLOAD_URL`).

```bash
sudo mkdir -p /var/www/chipshop-uploads
sudo chown -R <user-node>:<user-node> /var/www/chipshop-uploads
sudo chmod 755 /var/www/chipshop-uploads
```

Ce dossier n’est **pas** dans Git. Il doit survivre aux déploiements et être **sauvegardé**.

---

## 4. Variables `.env` prod

Copier `.env.example` puis renseigner :

```env
NODE_ENV=production

DATABASE_URL="postgresql://chipshop:MOT_DE_PASSE@127.0.0.1:5432/chipshop?schema=public"

BETTER_AUTH_SECRET="...32+ caractères aléatoires, jamais le secret de dev..."
# Obligatoire en HTTPS public — JAMAIS http://localhost:3011 (sinon TikTok code_challenge).
BETTER_AUTH_URL="https://shipshop.klambocore.com"
NEXT_PUBLIC_APP_URL="https://shipshop.klambocore.com"
SHIPSHOP_PUBLIC_URL="https://shipshop.klambocore.com"

# Login Kit (sinon /api/auth/sign-in/social → PROVIDER_NOT_FOUND)
TIKTOK_CLIENT_KEY="..."
TIKTOK_CLIENT_SECRET="..."
# Redirect TikTok à enregistrer dans le portail :
# https://shipshop.klambocore.com/api/auth/callback/tiktok

APP_NAME="Kuetu Shop"
NEXT_PUBLIC_APP_NAME="Kuetu Shop"

ENCRYPTION_SECRET="...autre secret, à ne jamais changer après coup..."

# Code PIN du portefeuille : 32 caractères au moins (openssl rand -hex 32).
# Absent : créer un PIN échoue (503, « maintenance »). Le changer annule tous les PIN.
WALLET_PIN_PEPPER="...encore un autre secret, à sauvegarder..."

UPLOAD_DIR=/var/www/chipshop-uploads
#UPLOAD_DIR=C:/chipshop-uploads
NEXT_PUBLIC_UPLOAD_URL=/uploads

CONTENT_SOURCE=system
NEXT_PUBLIC_SANITY_PROJECT_ID=
NEXT_PUBLIC_SANITY_DATASET=production
SANITY_API_READ_TOKEN=
# SANITY_API_WRITE_TOKEN=   # migration catalogue : pnpm sanity:migrate-tracks

MODERATION_PROVIDER=rekognition
MODERATION_FAIL_CLOSED=true
AWS_REGION=eu-west-1
AWS_ACCESS_KEY_ID="..."
AWS_SECRET_ACCESS_KEY="..."
# Sans ces clés, aucun scan NSFW (upload direct).
# ffmpeg sur le VPS : compression vidéo rapide (upload) + scan frames
# sudo apt install -y ffmpeg && which ffmpeg
FFMPEG_PATH=/usr/bin/ffmpeg

# Caisses d’entrée e-money (Airtel / Orange / Vodacom M-Pesa)
# Ce ne sont PAS des clés Wave Sénégal. Wave n’est pas en RDC.
# 1 solde client Kuetu Shop ; 3 numéros = caisses de collecte.
SHIPSHOP_MSISDN_MPESA=+243810000100
SHIPSHOP_MSISDN_ORANGE=+243890000100
SHIPSHOP_MSISDN_AIRTEL=+243990000100

# SMTP Hostinger (même stack qu’Eteyelo). Sans identifiants : log console.
SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=contact@klambocore.com
SMTP_PASS="..."
CONTACT_NAME=Kuetu Shop
CONTACT_EMAIL=contact@klambocore.com
CONTACT_PHONE=+243971651881

# OTP reset (défaut 15 si omis)
PASSWORD_RESET_TTL_MINUTES=15

# Sentry (vide = pas de remontée). Auth token seulement sur la machine de build.
SENTRY_DSN=
NEXT_PUBLIC_SENTRY_DSN=
SENTRY_ENVIRONMENT=production
SENTRY_ORG=
SENTRY_PROJECT=
# SENTRY_AUTH_TOKEN=
```

Notes :

- `BETTER_AUTH_URL` et `NEXT_PUBLIC_APP_URL` en **https**, sans slash final.
- `NEXT_PUBLIC_*` est figé au **`pnpm build`**. Changement de nom / URL → **rebuild**.
- `ENCRYPTION_SECRET` chiffre les clés SMS / WhatsApp. Si tu le changes, les clés déjà enregistrées sont illisibles.
- Deux hôtes (ex. `shipshop.klambocore.com` + un autre domaine) : il faudra les deux dans Better Auth (`trustedOrigins`), sinon cookies / login cassés.

---

## 5. Nginx

`client_max_body_size 12m` (uploads jusqu’à 10 Mo).  
Headers `Host` + `X-Forwarded-Proto https` (cookies auth en HTTPS).

Exemple :

```nginx
client_max_body_size 12m;

server {
    listen 80;
    server_name shipshop.klambocore.com;
    return 3012 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name shipshop.klambocore.com;

    # ssl_certificate / ssl_certificate_key  (Certbot)

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

SSL :

```bash
sudo certbot --nginx -d shipshop.klambocore.com
```

---

## 6. PM2

Chemin VPS : **`/var/www/shop/shipshop`**.  
L’app écoute en interne sur le **port 3000** (ou **3011** selon le process PM2).  
Nginx termine TLS et reverse-proxy vers ce port (`proxy_pass http://127.0.0.1:3011` si besoin).  
Le port Node ne doit **pas** être exposé publiquement.

Prérequis : `.env` prod, `pnpm install`, `pnpm prisma migrate deploy`, `pnpm build`.

```bash
cd /var/www/shop/shipshop

# une fois
npm i -g pm2   # si pm2 n’est pas déjà installé

pm2 start pnpm --name shipshop -- start
pm2 save
pm2 startup    # suivre la commande sudo qu’il affiche
```

Vidéos produit (MP4 fabriqués à partir des photos) : un worker séparé, priorité basse.

```bash
pm2 start "pnpm exec tsx scripts/media-worker.mts" --name shipshop-media
pm2 save
```

- ffmpeg requis (`FFMPEG_PATH` dans `.env`, ou `/usr/bin/ffmpeg`) ; version 5 ou plus conseillée.
- `MEDIA_WORKER_CONCURRENCY` (1 par défaut) : rendus en même temps.
- `MEDIA_WORKER_FAST_LANE` (1 par défaut, `0` pour l’enlever) : une place de plus pour les travaux courts (textes posés sur la vidéo, musique mixée), pour qu’une publication n’attende jamais derrière la longue vidéo d’un autre vendeur.
- **Sans ce worker, aucune vidéo n’est fabriquée** : les articles restent « Vidéo en préparation ». En local : `npm run media:worker` à côté de `npm run dev`.
- La police des textes (Poppins, licence OFL) est dans `assets/fonts/` : rien à installer.

Commandes utiles :

```bash
pm2 status
pm2 logs shipshop
pm2 restart shipshop
pm2 stop shipshop
```

Après un `git pull` :

```bash
cd /var/www/shop/shipshop
pnpm install --frozen-lockfile
pnpm prisma migrate deploy
pm2 stop shipshop
pnpm build
pm2 start shipshop
```

**`pnpm build`** (serveur) :

- heap Node plafonné à 2048 Mo
- saute le typecheck Next (`SHIPSHOP_BUILD_SKIP_TSC=1`) → plus d’exit **137** au « Running TypeScript… »
- typecheck local/CI : `pnpm typecheck` — build avec typecheck : `pnpm build:checked`

**Exit 137** = OOM (kernel). Ce n’est **pas** une erreur TypeScript.

- Ne pas forcer `NODE_OPTIONS=--max-old-space-size=3072` sur un VPS **2 Go** : le heap dépasse la RAM → 137 (et le flag dans le script `build` reste à 2048).
- Arrêter PM2 pendant le build (l’app + le compilateur se battent pour la RAM).
- Ajouter du swap si `free -h` montre `Swap: 0` :

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Si `pnpm install` affiche `ERR_PNPM_IGNORED_BUILDS` (`@prisma/engines`, `prisma`, `esbuild`, `unrs-resolver`) : le VPS tourne en pnpm 10/11, qui **bloque** ces scripts tant qu’ils ne sont pas dans `pnpm-workspace.yaml`. Vérifier que ce fichier est bien déployé, puis :

```bash
pnpm install
pnpm rebuild @prisma/engines prisma esbuild unrs-resolver sharp
```

Si `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` / `ERR_PNPM_NO_MATURE_MATCHING_VERSION` : pnpm refuse un paquet trop récent (souvent un canary `next` pendant « Preparing upgrade… »). `pnpm-workspace.yaml` exclut déjà `next` via `minimumReleaseAgeExclude`. Après `git pull` : `pnpm install --frozen-lockfile` puis `pnpm build`.

Si `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` sur d’autres paquets : les `overrides` dans `pnpm-workspace.yaml` figent les versions trop neuves. Relancer `pnpm install` après `git pull`.

Ne pas mettre `ignore-scripts=true` dans un `.npmrc` global du VPS (`pnpm config list`).

PM2 charge le `.env` du dossier via Next (`cwd` = `/var/www/shop/shipshop`).  
Si le process démarre sans les variables : `pm2 restart shipshop --update-env`.

---

## 7. Ordre de mise en ligne

1. DNS + Postgres (user / base / 5432 localhost)
2. Code + `.env` prod
3. Dossier `/var/www/chipshop-uploads` + droits
4. `pnpm install --frozen-lockfile`
5. `pnpm prisma migrate deploy`
6. `pm2 stop shipshop` puis `pnpm build`
7. PM2 + Nginx + SSL
8. Créer le **vrai owner** (pas `demo@chipshop.cd`)
9. Configurer SMS / WhatsApp dans `/shops/messaging` (clés Infobip / Klambo dans l’UI, pas dans `.env`)
10. Santé : `GET /api/health` et `GET /api/ready` (Postgres). Moniteurs UptimeRobot : `UPTIMEROBOT_API_KEY=... node scripts/uptimerobot-monitors.mjs`

---

## 8. Ce qu’on oublie souvent

| Sujet                                 | Pourquoi                                                           |
| ------------------------------------- | ------------------------------------------------------------------ |
| `pnpm-workspace.yaml` (`allowBuilds`) | pnpm 10/11 ignore sinon prisma/esbuild → `ERR_PNPM_IGNORED_BUILDS` |
| HTTPS + URL canonique                 | Auth Better Auth et liens d’invitation                             |
| `ENCRYPTION_SECRET`                   | Sinon fallback dangereux / clés illisibles plus tard               |
| `WALLET_PIN_PEPPER`                   | Sinon impossible de créer un code PIN, donc de payer un panier     |
| Uploads persistants                   | Hors Git, hors `.next`                                             |
| Pas d’e-mail                          | Les invitations vont dans les **logs**, pas en SMTP                |
| Compte owner                          | Créer le compte réel après migrate                                 |
| Backups                               | `pg_dump` **et** `/var/www/chipshop-uploads`                       |
| RAM / swap                            | Sinon `next build` est tué                                         |
| `NEXT_PUBLIC_*` au build              | Rebuild obligatoire après changement                               |

---

## 9. Anubis (anti-bot web, sans Docker)

Anubis se place **devant le HTML** uniquement. Les API mobile (`/api/*`) restent en direct sur Node (rate-limit Postgres + Security Center).

Procédure complète : `infrastructure/anubis/STAGING.md`.

Résumé :

```bash
cd /var/www/shop/shipshop/infrastructure/anubis
sudo sed -i 's/\r$//' install-native.sh   # si déployé depuis Windows
sudo bash install-native.sh
# puis fusionner nginx-shipshop-anubis.conf dans le vhost 443
sudo nginx -t && sudo systemctl reload nginx
```

Vérifier `TRUST_PROXY=1` dans `.env`. Retour arrière : `location /` → `127.0.0.1:3000`.

---

## 10. Backups

Conserver plusieurs jours, hors du seul disque du VPS si possible.
