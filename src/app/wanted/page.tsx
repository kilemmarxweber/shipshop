"use client";

import { usePageBack } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { WantedHomePane } from "@/components/wanted-home-pane";

export default function WantedListPage() {
  const { t } = useI18n();
  usePageBack({ fallbackHref: "/" });

  return (
    <div className="px-4 pb-8 pt-3">
      <h1 className="sr-only">{t("wanted.title")}</h1>
      <WantedHomePane />
    </div>
  );
}
