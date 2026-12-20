"use client";

import { usePageBack } from "@/components/back-nav-context";
import { PartnerSpace } from "@/components/shop-users/partner-space";

export default function PartnerSpacePage() {
  usePageBack({ fallbackHref: "/profile/settings" });
  return <PartnerSpace />;
}
