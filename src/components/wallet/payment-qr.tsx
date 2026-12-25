"use client";

import { qrSvgMarkup } from "@/lib/qr-svg";

/** The CinetPay payment page as a QR code, to pay from another phone. */
export function PaymentQr({ url, hint }: { url: string; hint: string }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div
        role="img"
        aria-label={hint}
        className="overflow-hidden rounded-xl"
        // Generated locally from a URL: the markup holds no user text.
        dangerouslySetInnerHTML={{ __html: qrSvgMarkup(url, "200px") }}
      />
      <p className="text-center text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
