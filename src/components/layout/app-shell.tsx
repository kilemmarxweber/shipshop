"use client";

import { BackButton } from "@/components/back-button";
import { FoxEmoji } from "@/components/fox-emoji";
import { FoxScrollAdOverlay } from "@/components/fox-scroll-ad-overlay";
import { useI18n } from "@/components/i18n-provider";
import { NewListingFlash } from "@/components/new-listing-flash";
import { SwipeBack } from "@/components/nav/swipe-back";
import { NotificationsBell } from "@/components/notifications-bell";
import { PullToRefresh } from "@/components/pull-to-refresh";
import { useInboxUnread } from "@/hooks/use-inbox-unread";
import { useVisualViewportLock } from "@/hooks/use-visual-viewport";
import { authClient } from "@/lib/auth-client";
import { useBumpOnIncrease } from "@/components/motion/animated-counter";
import { CART_UPDATED_EVENT, cartCountFromEvent } from "@/lib/cart-events";
import { fetchJson } from "@/lib/fetch-json";
import { useBindPageMediaSession } from "@/lib/page-media-session";
import { loginHref } from "@/lib/safe-next";
import { usePartnerAccount } from "@/lib/use-work-account";
import { armFeedSoundUnlock, enableFeedSound } from "@/lib/try-play-media";
import { cn } from "@/lib/utils";
import { House,
    AlertTriangle,
    Bell,
    Building2,
    Compass,
    Home,
    MessageCircle,
    Plus,
    ShoppingCart,
    User,
    Wallet,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { compactCount } from "@/lib/growth/challenge-look";

const NAV = [
  { href: "/", key: "home" as const, icon: Home },
  { href: "/discover", key: "discover" as const, icon: Compass },
  { href: "/publish", key: "publish" as const, icon: Plus, accent: true },
  { href: "/messages", key: "messages" as const, icon: MessageCircle },
  { href: "/cart", key: "cart" as const, icon: ShoppingCart },
] as const;

/** Partenaire de livraison : sa société, Découvrir (voir seulement), l'argent des courses. */
const PARTNER_NAV = [
  { href: "/profile", key: "company" as const, icon: Building2 },
  { href: "/discover", key: "discover" as const, icon: Compass },
  { href: "/wallet", key: "wallet" as const, icon: Wallet },
  { href: "/messages", key: "messages" as const, icon: MessageCircle },
] as const;

/** Pages d'achat ou de vente : un partenaire revient sur sa société. */
function partnerBlocked(pathname: string) {
  return (
    pathname === "/" ||
    ["/cart", "/publish", "/wanted"].some(
      (path) => pathname === path || pathname.startsWith(`${path}/`),
    )
  );
}

/** Pages avec un QR ou un total en bas d'écran : le bouton central reste dans la barre. */
function needsFlatFab(pathname: string) {
  return pathname === "/cart" || ["/orders/", "/tickets/", "/product/"].some((path) => pathname.startsWith(path));
}

function PublishFab({ flat }: { flat: boolean }) {
  return (
    <span className={cn("app-tabbar-fab", flat && "app-tabbar-fab-flat")} aria-hidden>
      <span className="app-tabbar-fab-layer app-tabbar-fab-fox">
        <FoxEmoji className={flat ? "size-10" : "size-[52px]"} alt="" />
      </span>
      <span className="app-tabbar-fab-layer app-tabbar-fab-plus">
        <Plus className={cn("text-white", flat ? "size-6" : "size-[30px]")} strokeWidth={2.6} />
      </span>
    </span>
  );
}

const TAB_ROOTS = new Set(["/", "/discover", "/publish", "/messages", "/cart"]);

const TopBarContext = createContext<{
  brand: React.ReactNode;
  actions: React.ReactNode;
} | null>(null);

/** Logo et actions (cloche, profil) : l'Accueil les pose sur la vidéo. */
export function useTopBar() {
  return useContext(TopBarContext);
}

function BrandLabel({ name }: { name: string }) {
  const compact = name.replace(/\s+/g, "") || "ShipShop";
  const shopAt = compact.toLowerCase().lastIndexOf("shop");
  const prefix = shopAt > 0 ? compact.slice(0, shopAt) : compact;
  const shop = shopAt >= 0 ? compact.slice(shopAt) : "";
  return (
    <>
      <span className="text-trust md:hidden">shop</span>
      <span className="hidden md:inline">
        {prefix}
        <span className="text-trust">{shop}</span>
      </span>
    </>
  );
}

export function AppShell({
  children,
  appName,
}: {
  children: React.ReactNode;
  appName: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const partner = usePartnerAccount();
  const blocked = partner && partnerBlocked(pathname);
  const flatFab = needsFlatFab(pathname);
  useBindPageMediaSession();
  const { t } = useI18n();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const userId = session?.user?.id;
  const [cartCount, setCartCount] = useState(0);
  const inbox = useInboxUnread(userId, pathname);
  const [cartTick, setCartTick] = useState(0);
  useVisualViewportLock();
  useEffect(() => {
    armFeedSoundUnlock();
  }, []);

  useEffect(() => {
    const bumpCart = (event: Event) => {
      const count = cartCountFromEvent(event);
      if (typeof count === "number") setCartCount(count);
      setCartTick((n) => n + 1);
    };
    window.addEventListener(CART_UPDATED_EVENT, bumpCart);
    return () => {
      window.removeEventListener(CART_UPDATED_EVENT, bumpCart);
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      setCartCount(0);
      return;
    }
    void fetchJson<{ count?: number }>("/api/cart")
      .then((cart) => {
        setCartCount(cart.data?.count ?? 0);
      })
      .catch(() => {
        setCartCount(0);
      });
  }, [userId, pathname, cartTick]);

  const liveRoom = pathname.startsWith("/live/");
  const hideChrome =
    pathname.startsWith("/auth") ||
    pathname.startsWith("/onboarding") ||
    pathname.startsWith("/studio") ||
    liveRoom;
  const hideBackOn = new Set([
    "/",
    "/discover",
    "/publish",
    "/messages",
    "/cart",
    "/ai-chat",
    ...(partner ? ["/profile", "/wallet"] : []),
  ]);
  const showBack = !hideChrome && !hideBackOn.has(pathname);
  const nav = partner ? PARTNER_NAV : NAV;
  const homeHref = partner ? "/profile" : "/";

  useEffect(() => {
    if (blocked) router.replace("/profile");
  }, [blocked, router]);

  useEffect(() => {
    const root = document.documentElement;
    if (!hideChrome) root.dataset.tabbarOpen = "1";
    else delete root.dataset.tabbarOpen;
    return () => {
      delete root.dataset.tabbarOpen;
    };
  }, [hideChrome]);

  const { urgentCount, unreadMessages } = inbox;
  // Pastilles qui rebondissent quand le compte monte (comme l'app).
  const cartBump = useBumpOnIncrease(cartCount);
  const messagesBump = useBumpOnIncrease(unreadMessages);
  const feedLayout = pathname === "/" || pathname.startsWith("/shop/");

  function onChromeNav(
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string,
  ) {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return;
    }
    // Découvrir : le son reste un choix, carte par carte.
    if (href === "/") enableFeedSound();
    if (pathname === href) {
      event.preventDefault();
      if (href === "/") {
        window.dispatchEvent(new Event("ss:home-feed"));
      }
      if (href === "/discover") {
        window.dispatchEvent(new Event("ss:discover-feed"));
      }
    }
  }

  /* Onglets principaux, profil et réglages : pas de barre du haut, comme dans l'app. */
  const noTopBar =
    TAB_ROOTS.has(pathname) || pathname.startsWith("/profile") || pathname === "/wanted/new";
  const brand = (iconOnly: boolean) => (
    <Link
      href={homeHref}
      aria-label={appName}
      onClick={(event) => onChromeNav(event, homeHref)}
      className="flex min-w-0 items-center gap-1.5 md:gap-2"
    >
      <div className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-transparent">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/shipshop-fox.png" alt="" className="size-8 object-contain" />
      </div>
      {iconOnly ? null : (
        <span className="font-heading truncate text-lg font-bold tracking-tight whitespace-nowrap">
          <BrandLabel name={appName} />
        </span>
      )}
    </Link>
  );
  const actions = sessionPending && !session ? (
    // Session pas encore connue : ni « connecté » ni « déconnecté ».
    <>
      <span className="size-9 rounded-full border border-border bg-muted/50" aria-hidden />
      <span className="size-9 rounded-full border border-border bg-muted/50" aria-hidden />
    </>
  ) : (
    <>
                    {session ? (
                      <NotificationsBell
                        userId={userId}
                        unreadMessages={unreadMessages}
                        unreadComments={inbox.unreadComments}
                        urgentCount={urgentCount}
                        conversations={inbox.conversations}
                        comments={inbox.comments}
                      />
                    ) : (
                      <Link
                        href="/auth/login"
                        className="relative grid size-9 place-items-center rounded-full border border-border bg-muted/50 text-foreground"
                        aria-label={t("nav.notifications")}
                      >
                        <Bell className="size-4" />
                      </Link>
                    )}
                    <Link
                      href={session ? "/profile" : loginHref("/profile")}
                      prefetch={false}
                      onClick={(event) =>
                        onChromeNav(
                          event,
                          session ? "/profile" : loginHref("/profile"),
                        )
                      }
                      className="grid size-9 place-items-center overflow-hidden rounded-full border border-border bg-muted/50"
                      aria-label={t("nav.profile")}
                    >
                      {session?.user?.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={session.user.image}
                          alt=""
                          className="size-full object-cover"
                        />
                      ) : (
                        <User className="size-4" />
                      )}
                    </Link>
    </>
  );

  return (
    <TopBarContext.Provider value={{ brand: brand(true), actions }}>
      <div className="app-viewport">
        <div className={cn("app-shell", liveRoom && "app-shell-live")}>
          <PullToRefresh>
            {!hideChrome && !noTopBar && (
              <header className="z-40 shrink-0 border-b border-border bg-background px-3 pb-1.5 pt-[max(0.65rem,env(safe-area-inset-top))] sm:px-4">
                <div className="flex items-center justify-between gap-1.5">
                  {brand(false)}
                  <div className="flex items-center justify-end gap-2">
                    {actions}
                  </div>
                </div>
              </header>
            )}
            {!hideChrome && <NewListingFlash />}
            {!hideChrome && <FoxScrollAdOverlay />}

            <main
              className={cn(
                "app-main",
                feedLayout && "app-main-feed",
                pathname.startsWith("/shop/") && "app-main-shop-feed",
                pathname.startsWith("/messages/") && "app-main-chat",
                pathname.startsWith("/discover") && "app-main-discover",
                liveRoom && "app-main-live",
                !hideChrome &&
                  !feedLayout &&
                  "pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))]",
                feedLayout && "pb-0",
                noTopBar && !feedLayout && "pt-[env(safe-area-inset-top)]",
              )}
            >
              {showBack && (
                <div className="sticky top-2 z-40 mt-2 flex shrink-0 items-center justify-between gap-3 px-4 pt-1">
                  <BackButton inline fixed={false} />
                  {/* Suivi de commande : retour direct à l'accueil. */}
                  {pathname.startsWith("/orders/") && !pathname.endsWith("/chat") ? (
                    <Link
                      href={homeHref}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-xs font-bold"
                    >
                      <House className="size-3.5" /> {t("nav.home")}
                    </Link>
                  ) : null}
                </div>
              )}
              <div
                className={cn(
                  "app-page",
                  pathname.startsWith("/shop/") && "app-page-shop-feed",
                )}
              >
                {blocked ? null : children}
              </div>
            </main>

            {!hideChrome && (
              <nav
                className="app-tabbar pointer-events-none absolute right-0 bottom-0 left-0 z-40 h-[calc(4rem+max(0.5rem,env(safe-area-inset-bottom,0px)))] overflow-visible"
                aria-label="Navigation"
              >
                <div
                  className="app-tabbar-shape"
                  // Pas de bouton central (partenaire) ou bouton dans la barre : pas d'encoche.
                  style={partner || flatFab ? { maskImage: "none", WebkitMaskImage: "none" } : undefined}
                  aria-hidden
                />
                <div className="app-tabbar-safe" aria-hidden />
                <div
                  className={cn(
                    "pointer-events-auto relative grid h-16",
                    partner ? "grid-cols-4" : "grid-cols-5",
                  )}
                >
                  {nav.map((item) => {
                    const active =
                      item.href === "/"
                        ? pathname === "/"
                        : pathname.startsWith(item.href) ||
                          (item.href === "/profile" && pathname.startsWith("/partner"));
                    const Icon = item.icon;
                    const isPublish = item.href === "/publish";
                    const href =
                      isPublish && !session ? loginHref("/publish") : item.href;
                    return (
                      <Link
                        key={item.href}
                        href={href}
                        prefetch={false}
                        aria-label={t(`nav.${item.key}`)}
                        data-feed-sound={
                          item.href === "/" || item.href === "/discover"
                            ? "1"
                            : undefined
                        }
                        onClick={(event) => onChromeNav(event, item.href)}
                        className={cn(
                          "flex flex-col items-center overflow-visible pt-2.5 text-[11px] font-bold tabular-nums transition-colors duration-150",
                          isPublish && "justify-start pt-0",
                          active
                            ? "text-primary"
                            : "text-(--tabbar-inactive) hover:text-foreground",
                        )}
                      >
                        {isPublish ? (
                          <PublishFab flat={flatFab} />
                        ) : (
                          <span className="relative">
                            <Icon
                              className={cn(
                                "size-6 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:transition-none",
                                active && "-translate-y-[1.5px] scale-[1.08]",
                              )}
                              strokeWidth={active ? 2.35 : 1.9}
                              fill="none"
                            />
                            {item.href === "/cart" && cartCount > 0 && (
                              <span
                                key={cartBump.key}
                                className={cn(
                                  "absolute -top-1 -right-2.5 grid min-w-4 place-items-center rounded-full bg-[#FF7A00] px-0.5 text-[10px] font-extrabold text-white",
                                  cartBump.className,
                                )}
                              >
                                {compactCount(cartCount)}
                              </span>
                            )}
                            {item.href === "/messages" &&
                              (urgentCount > 0 || unreadMessages > 0) && (
                                <span
                                  key={messagesBump.key}
                                  className={cn(
                                    "absolute -top-1.5 -right-2.5 grid min-w-4 place-items-center rounded-full px-0.5 text-[10px] font-extrabold shadow",
                                    messagesBump.className,
                                    urgentCount > 0
                                      ? "size-4 bg-amber-500 text-black"
                                      : "bg-[#FF7A00] text-white",
                                  )}
                                >
                                  {urgentCount > 0 ? (
                                    <AlertTriangle className="size-2.5" />
                                  ) : (
                                    compactCount(unreadMessages)
                                  )}
                                </span>
                              )}
                          </span>
                        )}
                        {isPublish ? (
                          <span className="sr-only">{t("nav.publish")}</span>
                        ) : (
                          <span className="mt-0.5">{t(`nav.${item.key}`)}</span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </nav>
            )}
          </PullToRefresh>
        </div>
      </div>
      {/* L'assistant a sa propre flèche Retour : ce n'est pas un onglet. */}
      <SwipeBack
        atRoot={
          (hideBackOn.has(pathname) && pathname !== "/ai-chat") || pathname.startsWith("/studio")
        }
      />
    </TopBarContext.Provider>
  );
}
