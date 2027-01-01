import {
    accountCountry,
    accountMinAge,
    ageFrom,
    parseBirthDate,
} from "@/lib/age";
import {
    assertLoginAllowed,
    recordLoginFailure,
    recordLoginSuccess,
    requestClientIp,
} from "@/lib/auth-login-security";
import { emailFromPhone, isPhoneBackedEmail } from "@/lib/auth-register";
import { LEGAL_DOCS } from "@/lib/legal/content";
import { isPlatformRole, orgAccessControl, orgRoles } from "@/lib/org-access";
import {
    isTemporaryPhone,
    looksLikeEmail,
    normalizeAccountPhone,
} from "@/lib/phone";
import { prisma } from "@/lib/prisma";
import { noteSocialProfile } from "@/lib/social-link";
import { ensureMembership } from "@/lib/system-org";
import { pickTemporaryPhone } from "@/lib/temp-phone";
import {
    applyTikTokPkceToAuthorizeUrl,
    isTikTokAuthorizeUrl,
} from "@/lib/tiktok-pkce";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import {
    APIError,
    createAuthMiddleware,
    getOAuthState,
    isAPIError,
} from "better-auth/api";
import { bearer, organization } from "better-auth/plugins";

function isLoopbackOrigin(url: string) {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

/**
 * URL publique pour OAuth / cookies.
 * Sur le VPS l’app écoute souvent `http://127.0.0.1:3011` — ne jamais
 * exposer ça comme redirect_uri TikTok (sinon error code_challenge / Desktop).
 */
function authPublicBaseURL() {
  const configured = (process.env.BETTER_AUTH_URL ?? "").replace(/\/$/, "");
  const publicUrl = (
    process.env.SHIPSHOP_PUBLIC_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    ""
  ).replace(/\/$/, "");

  if (configured && !isLoopbackOrigin(configured)) return configured;
  if (publicUrl.startsWith("https://")) return publicUrl;
  if (configured) return configured;
  return "http://localhost:3000";
}

function trustedOrigins() {
  const base = authPublicBaseURL();
  const configured = (process.env.BETTER_AUTH_URL ?? "").replace(/\/$/, "");
  const app = (process.env.NEXT_PUBLIC_APP_URL ?? base).replace(/\/$/, "");
  const publicUrl = (process.env.SHIPSHOP_PUBLIC_URL ?? "").replace(/\/$/, "");
  const extra = (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  return Array.from(
    new Set(
      [
        base,
        configured,
        app,
        publicUrl,
        "http://localhost:3000",
        "http://localhost:3011",
        "http://localhost:8081",
        "https://shipshop.klambocore.com",
        "shipshop://",
        "shipshop://app",
        "exp://",
        "exp://**",
        ...extra,
      ].filter(Boolean),
    ),
  );
}

/** Champ texte du corps de requête, vide s'il manque ou n'est pas du texte. */
function bodyText(body: unknown, key: string) {
  const value =
    body && typeof body === "object"
      ? (body as Record<string, unknown>)[key]
      : null;
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Identifiant saisi : le site envoie e-mail ou numéro dans `email`, les
 * versions de l'app déjà installées envoient le numéro dans `phone`.
 */
function signInIdentifier(body: unknown) {
  return bodyText(body, "email") || bodyText(body, "phone");
}

/**
 * Date de naissance envoyée à l'inscription. Absente avec les anciennes
 * versions de l'app : le compte est créé, la question est posée ensuite.
 */
function signUpBirthDate(body: unknown, phone: string | null) {
  const raw = bodyText(body, "dateOfBirth");
  if (!raw) return null;
  const birthDate = parseBirthDate(raw);
  if (!birthDate) {
    throw new APIError("BAD_REQUEST", {
      message: "Date de naissance invalide",
      code: "BIRTHDATE_INVALID",
    });
  }
  const minAge = accountMinAge(
    accountCountry(bodyText(body, "country"), phone),
  );
  if (ageFrom(birthDate) < minAge) {
    throw new APIError("FORBIDDEN", {
      message: "Tu ne peux pas encore ouvrir un compte Kuetu Shop.",
      code: "AGE_TOO_YOUNG",
    });
  }
  return birthDate;
}

/**
 * Version des CGU cochée à l'inscription. L'app envoie la version qu'elle a
 * affichée ; le site (servi par ce serveur) affiche celle en vigueur. Absente
 * avec les anciennes versions de l'app : rien n'est enregistré.
 */
function signUpTermsVersion(body: unknown) {
  const raw = bodyText(body, "acceptedTermsVersion");
  if (/^\d{1,3}(\.\d{1,3}){0,2}$/.test(raw)) return raw;
  const accepted =
    body && typeof body === "object"
      ? (body as Record<string, unknown>).acceptedTerms
      : null;
  return accepted === true ? LEGAL_DOCS.cgu.version : null;
}

/**
 * Compte créé par Google, Facebook ou TikTok : l'écran de connexion (app et
 * site) annonce sous les boutons « En continuant, tu acceptes les CGU ».
 */
function isSocialSignUp(path: string | undefined) {
  return Boolean(
    path &&
      (path.startsWith("/callback/") ||
        path.startsWith("/oauth2/callback/") ||
        path === "/sign-in/social"),
  );
}

function googleClientIds() {
  const web = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!web) return null;
  const extras = [
    process.env.GOOGLE_IOS_CLIENT_ID,
    process.env.GOOGLE_ANDROID_CLIENT_ID,
  ]
    .map((id) => id?.trim())
    .filter((id): id is string => Boolean(id));
  return extras.length ? [web, ...extras] : web;
}

function socialProvidersConfig() {
  const providers: NonNullable<
    Parameters<typeof betterAuth>[0]["socialProviders"]
  > = {};

  const googleId = googleClientIds();
  const googleSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (googleId && googleSecret) {
    providers.google = {
      clientId: googleId,
      clientSecret: googleSecret,
      // E-mail déjà inscrit sans Google : prépare « Relier à ton compte ».
      mapProfileToUser: async (profile) => {
        await noteSocialProfile("google", {
          accountId: profile.sub,
          email: profile.email,
          emailVerified: profile.email_verified,
        });
        return {};
      },
    };
  }

  const facebookId = process.env.FACEBOOK_CLIENT_ID?.trim();
  const facebookSecret = process.env.FACEBOOK_CLIENT_SECRET?.trim();
  if (facebookId && facebookSecret) {
    providers.facebook = {
      clientId: facebookId,
      clientSecret: facebookSecret,
      mapProfileToUser: async (profile) => {
        const raw = profile as { id?: string; sub?: string; email?: string };
        const accountId = raw.sub ?? raw.id;
        // Compte Facebook ouvert par téléphone ou e-mail refusé : sans
        // adresse, Better Auth échoue (email_not_found). On ouvre le compte
        // avec une adresse fictive, l'app propose ensuite d'en relier une.
        if (!raw.email && accountId) {
          return {
            email: `${accountId}@facebook.placeholder.invalid`,
            emailVerified: false,
          };
        }
        await noteSocialProfile("facebook", {
          accountId,
          email: raw.email,
          emailVerified: false,
        });
        return {};
      },
    };
  }

  const tiktokKey = process.env.TIKTOK_CLIENT_KEY?.trim();
  const tiktokSecret = process.env.TIKTOK_CLIENT_SECRET?.trim();
  if (tiktokKey && tiktokSecret) {
    // TikTok Web Login Kit exige HTTPS. En local (Desktop/loopback), PKCE hex
    // est injecté via hooks.after — le provider Better Auth l'omet encore.
    const publicBase = authPublicBaseURL();
    const redirectURI =
      process.env.TIKTOK_REDIRECT_URI?.trim() ||
      (publicBase.startsWith("https://")
        ? `${publicBase}/api/auth/callback/tiktok`
        : undefined);
    providers.tiktok = {
      // TikTok n'utilise que clientKey ; Better Auth teste quand même clientId
      // et loggue sinon « missing clientId or clientSecret » à tort.
      clientId: tiktokKey as never,
      clientKey: tiktokKey,
      clientSecret: tiktokSecret,
      // Better Auth ne demande que user.info.profile, mais lit ensuite
      // open_id / display_name / avatar (scope user.info.basic) : sans lui
      // TikTok refuse /v2/user/info et la connexion échoue au retour.
      scope: ["user.info.basic"],
      ...(redirectURI ? { redirectURI } : {}),
    };
  }

  return providers;
}

/** Better Auth tiktok.createAuthorizationURL ignore codeVerifier — PKCE Desktop. */
async function injectTikTokDesktopPkce(ctx: {
  path?: string;
  context: {
    returned?: unknown;
    responseHeaders?: Headers | null;
    logger?: { warn: (msg: string) => void };
  };
}) {
  const path = ctx.path ?? "";
  if (
    path !== "/sign-in/social" &&
    path !== "/link-social" &&
    !path.startsWith("/sign-in/social")
  ) {
    return;
  }

  const returned = ctx.context.returned;
  if (
    !returned ||
    typeof returned !== "object" ||
    !("url" in returned) ||
    typeof (returned as { url?: unknown }).url !== "string"
  ) {
    return;
  }

  const rawUrl = (returned as { url: string }).url;
  if (!isTikTokAuthorizeUrl(rawUrl)) return;

  const oauthState = await getOAuthState();
  const codeVerifier =
    oauthState &&
    typeof oauthState === "object" &&
    typeof (oauthState as { codeVerifier?: unknown }).codeVerifier === "string"
      ? (oauthState as { codeVerifier: string }).codeVerifier
      : null;
  if (!codeVerifier) {
    ctx.context.logger?.warn(
      "[tiktok] OAuth state sans codeVerifier — PKCE non injecté",
    );
    return;
  }

  const fixed = applyTikTokPkceToAuthorizeUrl(rawUrl, codeVerifier);
  if (fixed === rawUrl) return;

  ctx.context.returned = { ...(returned as object), url: fixed };
  const location = ctx.context.responseHeaders?.get("Location");
  if (location && isTikTokAuthorizeUrl(location)) {
    ctx.context.responseHeaders?.set("Location", fixed);
  }
}

export const auth = betterAuth({
  baseURL: authPublicBaseURL(),
  trustedOrigins: trustedOrigins(),
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  emailAndPassword: {
    enabled: true,
  },
  socialProviders: socialProvidersConfig(),
  account: {
    encryptOAuthTokens: true,
    accountLinking: {
      enabled: true,
      // Ne jamais fusionner deux comptes uniquement parce que l'e-mail match.
      disableImplicitLinking: true,
      trustedProviders: ["google", "facebook", "tiktok"],
      allowDifferentEmails: true,
    },
  },
  // Better Auth rate-limit (IP/path) — stockage DB pour multi-instances.
  // Docs: https://www.better-auth.com/docs/concepts/rate-limit (v1.7.x)
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    storage: "database",
    modelName: "rateLimit",
    customRules: {
      // Lecture de session, à chaque ouverture de page : jamais limitée. Le
      // compteur est par adresse IP, et les abonnés d'un opérateur mobile
      // partagent la même : au-delà du quota, tous passaient pour déconnectés.
      "/get-session": false,
      "/sign-in/email": {
        window: 60,
        max: 20,
      },
      "/sign-up/email": {
        window: 60,
        max: 10,
      },
      "/sign-in/social": {
        window: 60,
        max: 30,
      },
      "/request-password-reset": {
        window: 60,
        max: 5,
      },
      "/forget-password": {
        window: 60,
        max: 5,
      },
    },
  },
  user: {
    additionalFields: {
      phone: {
        type: "string",
        required: false,
      },
      // Jamais écrits depuis le corps d'une requête (inscription, update-user) :
      // seuls les hooks et /api/account/birth-date les remplissent.
      birthDate: {
        type: "date",
        required: false,
        input: false,
        returned: false,
      },
      countryCode: {
        type: "string",
        required: false,
        input: false,
        returned: false,
      },
      termsAcceptedAt: {
        type: "date",
        required: false,
        input: false,
        returned: false,
      },
      termsVersion: {
        type: "string",
        required: false,
        input: false,
        returned: false,
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Le numéro passe par /api/profile, qui impose l'indicatif et l'unicité.
      if (
        ctx.path === "/update-user" &&
        ctx.body &&
        typeof ctx.body === "object" &&
        "phone" in ctx.body
      ) {
        throw new APIError("BAD_REQUEST", {
          message: "Modifie ton numéro depuis ton profil",
          code: "PHONE_UPDATE_NOT_ALLOWED",
        });
      }
      if (ctx.path === "/sign-up/email") {
        const rawPhone = bodyText(ctx.body, "phone");
        const rawEmail = bodyText(ctx.body, "email").toLowerCase();

        // Inscription par e-mail seul : numéro WhatsApp provisoire du pays,
        // à remplacer dans le profil. Il ne permet jamais de se connecter.
        if (!rawPhone && rawEmail && !isPhoneBackedEmail(rawEmail)) {
          if (!looksLikeEmail(rawEmail)) {
            throw new APIError("BAD_REQUEST", {
              message: "E-mail invalide",
              code: "EMAIL_INVALID",
            });
          }
          signUpBirthDate(ctx.body, null);
          const temporaryPhone = await pickTemporaryPhone(
            bodyText(ctx.body, "country"),
            async (candidate) =>
              Boolean(
                await prisma.user.findFirst({
                  where: { phone: candidate },
                  select: { id: true },
                }),
              ),
          );
          return {
            context: {
              ...ctx,
              body: {
                ...ctx.body,
                phone: temporaryPhone ?? undefined,
                email: rawEmail,
              },
            },
          };
        }

        const phone = normalizeAccountPhone(
          rawPhone,
          bodyText(ctx.body, "country"),
        );
        if (!phone) {
          throw new APIError("BAD_REQUEST", {
            message: "Numéro de téléphone invalide",
            code: "PHONE_INVALID",
          });
        }
        signUpBirthDate(ctx.body, phone);
        const taken = await prisma.user.findFirst({
          where: { phone },
          select: { id: true },
        });
        if (taken) {
          throw new APIError("CONFLICT", {
            message: "Ce numéro est déjà utilisé",
            code: "PHONE_TAKEN",
          });
        }
        let email = rawEmail;
        if (!email || isPhoneBackedEmail(email)) {
          email = emailFromPhone(phone);
        } else if (!looksLikeEmail(email)) {
          throw new APIError("BAD_REQUEST", {
            message: "E-mail invalide",
            code: "EMAIL_INVALID",
          });
        }
        return {
          context: {
            ...ctx,
            body: { ...ctx.body, phone, email },
          },
        };
      }
      if (ctx.path === "/sign-in/email") {
        const raw = signInIdentifier(ctx.body);
        const ip = requestClientIp({
          headers: ctx.headers,
          request: ctx.request,
        });

        // Limitation compte/IP avant vérification du mot de passe. Le compte
        // est suivi sous son e-mail, comme dans le hook `after`, que la
        // personne ait saisi son e-mail ou son numéro.
        const assertNotLocked = async (subjectRaw: string) => {
          const gate = await assertLoginAllowed({ subjectRaw, ip });
          if (!gate.blocked) return;
          throw new APIError("TOO_MANY_REQUESTS", {
            message:
              "Plusieurs tentatives erronées. Votre compte est temporairement bloqué. Réessaie plus tard.",
          });
        };

        if (raw.includes("@")) {
          const email = raw.toLowerCase();
          if (isPhoneBackedEmail(email) || !looksLikeEmail(email)) {
            throw new APIError("BAD_REQUEST", {
              message: "E-mail invalide",
              code: "EMAIL_INVALID",
            });
          }
          await assertNotLocked(email);
          return {
            context: {
              ...ctx,
              body: { ...ctx.body, email },
            },
          };
        }
        const phone = normalizeAccountPhone(raw);
        if (!phone) {
          throw new APIError("BAD_REQUEST", {
            message: "Numéro de téléphone invalide",
            code: "PHONE_INVALID",
          });
        }
        const user = await prisma.user.findFirst({
          where: { phone },
          select: { email: true },
        });
        await assertNotLocked(user?.email ?? phone);
        // Réponse générique : ne pas révéler si le numéro existe.
        if (!user?.email) {
          await recordLoginFailure({
            subjectRaw: phone,
            ip,
            userAgent: ctx.headers?.get("user-agent"),
          });
          throw new APIError("UNAUTHORIZED", {
            message: "Invalid email or password",
            code: "INVALID_EMAIL_OR_PASSWORD",
          });
        }
        return {
          context: {
            ...ctx,
            body: { ...ctx.body, email: user.email },
          },
        };
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      await injectTikTokDesktopPkce(ctx);

      if (ctx.path !== "/sign-in/email") return;
      const subject = signInIdentifier(ctx.body);
      if (!subject) return;
      const ip = requestClientIp({
        headers: ctx.headers,
        request: ctx.request,
      });
      const ua = ctx.headers?.get("user-agent");
      const returned = ctx.context.returned;

      if (isAPIError(returned)) {
        // Échec mot de passe / auth — compter même si le compte n'existe pas
        // (Better Auth renvoie le même UNAUTHORIZED).
        if (
          returned.statusCode === 401 ||
          returned.status === "UNAUTHORIZED" ||
          returned.statusCode === 429
        ) {
          // 429 déjà géré (lock) : ne pas prolonger.
          if (
            returned.statusCode === 429 ||
            returned.status === "TOO_MANY_REQUESTS"
          ) {
            return;
          }
          await recordLoginFailure({
            subjectRaw: subject,
            ip,
            userAgent: ua,
          });
        }
        return;
      }

      // Succès : session créée
      if (returned && typeof returned === "object") {
        await recordLoginSuccess({ subjectRaw: subject, ip });
      }
    }),
  },
  plugins: [
    bearer(),
    organization({
      // Une seule org système (Kuetu Shop) — les vendeurs s'y rattachent
      allowUserToCreateOrganization: false,
      organizationLimit: 1,
      membershipLimit: 500,
      invitationExpiresIn: 60 * 60 * 24 * 7,
      ac: orgAccessControl,
      roles: orgRoles,
      organizationHooks: {
        async beforeCreateInvitation({ invitation, inviter, organization }) {
          const member = await prisma.member.findFirst({
            where: {
              userId: inviter.id,
              organizationId: organization.id,
            },
          });
          if (!isPlatformRole(member?.role)) {
            return { data: { role: "member" } };
          }
          if (member?.role !== "owner" && invitation.role === "owner") {
            return { data: { role: "admin" } };
          }
        },
      },
      async sendInvitationEmail(data) {
        // V1: log invitation link (no email provider yet)
        const base = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
        console.log(
          `[invite] ${data.email} → ${base}/auth/accept-invite?invitationId=${data.id}`,
        );
      },
    }),
  ],
  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) => {
          if (isSocialSignUp(ctx?.path)) {
            return {
              data: {
                ...user,
                termsVersion: LEGAL_DOCS.cgu.version,
                termsAcceptedAt: new Date(),
              },
            };
          }
          if (ctx?.path !== "/sign-up/email") return;
          const phone =
            typeof user.phone === "string" && !isTemporaryPhone(user.phone)
              ? user.phone
              : null;
          const birthDate = signUpBirthDate(ctx.body, phone);
          const countryCode = accountCountry(
            bodyText(ctx.body, "country"),
            phone,
          );
          const termsVersion = signUpTermsVersion(ctx.body);
          return {
            data: {
              ...user,
              ...(birthDate ? { birthDate } : {}),
              ...(countryCode ? { countryCode } : {}),
              ...(termsVersion
                ? { termsVersion, termsAcceptedAt: new Date() }
                : {}),
            },
          };
        },
        after: async (user) => {
          await prisma.wallet.create({
            data: {
              userId: user.id,
              balanceCents: 0,
              currency: "USD",
            },
          });
          await ensureMembership(user.id);
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { disabledAt: true },
          });
          if (user?.disabledAt) {
            throw new APIError("FORBIDDEN", {
              message: "Compte désactivé — contenu interdit",
              code: "ACCOUNT_DISABLED",
            });
          }
          return { data: session };
        },
        after: async (session) => {
          await ensureMembership(session.userId);
        },
      },
    },
  },
});

export type Session = typeof auth.$Infer.Session;
