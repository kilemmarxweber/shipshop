"use client";

import { useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { usePageBack } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { PageLoader } from "@/components/page-loader";
import type { WantedListItem } from "@/components/wanted-card";
import { WantedHomePane } from "@/components/wanted-home-pane";

export default function WantedListPage() {
  const { t } = useI18n();
  usePageBack({ fallbackHref: "/" });
  const [items, setItems] = useState<WantedListItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let stop = false;
    async function pull() {
      const { data } = await fetchJson<{ requests?: WantedListItem[] }>(
        "/api/wanted",
      );
      if (stop) return;
      setItems(data?.requests ?? []);
      setLoading(false);
    }
    void pull();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void pull();
    }, 6000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <div className="px-4 pb-8 pt-3">
      <h1 className="sr-only">{t("wanted.title")}</h1>
      {loading ? <PageLoader /> : <WantedHomePane items={items} />}
    </div>
  );
}
