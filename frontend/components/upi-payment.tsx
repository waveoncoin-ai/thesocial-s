"use client";

import { Copy, QrCode, Smartphone } from "lucide-react";
import { useEffect, useId, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { rupees, type ShopOrder } from "@/lib/api";
import { sweepFrom, sweepPage } from "./liquid-glass/glass-sweep";
import { PaletteGlassButton } from "./ui/palette-glass-button";

const upiSweepColors = ["#104427", "#176137", "#46b670", "#e4f6e9"];
const iosUpiApps = [
  { name: "Google Pay", prefix: "gpay://upi/pay" },
  { name: "PhonePe", prefix: "phonepe://pay" },
  { name: "Navi UPI", prefix: "navi://upi/pay" },
  { name: "Paytm", prefix: "paytmmp://upi/pay" },
  { name: "BHIM", prefix: "bhim://upi/pay" },
  { name: "CRED", prefix: "credpay://upi/pay" },
];

export function UpiPayment({ shop }: { shop: ShopOrder }) {
  const [copyStatus, setCopyStatus] = useState("");
  const [handoff, setHandoff] = useState(false);
  const [device, setDevice] = useState<"ios" | "generic" | null>(null);
  const [showApps, setShowApps] = useState(false);
  const appsId = useId();

  useEffect(() => {
    const { userAgent, maxTouchPoints } = navigator;
    const appleMobile = /iPhone|iPad|iPod/i.test(userAgent)
      || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
    setDevice(appleMobile ? "ios" : "generic");
  }, []);

  const payment = shop.upi_payment;
  if (!payment) return null;
  const amount = rupees(shop.subtotal - shop.discount);
  const payLabel = `Pay ${amount} via UPI`;
  const paymentQuery = showApps ? new URL(payment.uri).search : "";

  async function copyPayee(payee: string) {
    try {
      await navigator.clipboard.writeText(payee);
      setCopyStatus("UPI ID copied.");
    } catch {
      setCopyStatus("Select the UPI ID to copy it manually.");
    }
  }

  function playPaymentSweep(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const origin = sweepFrom(event.currentTarget, "center");
    const style = getComputedStyle(event.currentTarget);
    const palette = ["--header", "--primary", "--accent", "--background"].map(name => style.getPropertyValue(name).trim());
    const colors = palette.every(color => /^#[0-9a-f]{6}$/i.test(color)) ? palette : upiSweepColors;
    // The native link opens the UPI app on this tap. Paint the sweep after link activation.
    requestAnimationFrame(() => {
      const showHandoff = () => setHandoff(true);
      if (!sweepPage({
        ...origin,
        colors,
        tune: { gather: 200 },
        work: Promise.resolve(),
        change: () => flushSync(showHandoff),
      })) showHandoff();
    });
  }

  return <div className="upi-payment stack">
    <dl className="upi-recipient">
      <div><dt>Pay to</dt><dd>{payment.payee}</dd></div>
      <button className="button button-outline" aria-label={`Copy UPI ID for ${shop.shop_name}`} type="button" onClick={() => void copyPayee(payment.payee)}><Copy size={16} /> Copy</button>
    </dl>
    {copyStatus && <p role="status">{copyStatus}</p>}
    <PaletteGlassButton asChild className="upi-pay-button" icon={<Smartphone aria-hidden="true" />} iconPosition="start">
      {device === "generic"
        ? <a href={payment.uri} onClick={playPaymentSweep}>{payLabel}</a>
        : <button type="button" disabled={!device} aria-expanded={showApps} aria-controls={showApps ? appsId : undefined} onClick={() => setShowApps(open => !open)}>{payLabel}</button>}
    </PaletteGlassButton>
    {showApps && <section className="upi-app-picker" id={appsId} aria-labelledby={`${appsId}-heading`}>
      <h3 id={`${appsId}-heading`}>Choose a UPI app</h3>
      <p>Choose an app installed on this device, or scan the QR below.</p>
      <div className="upi-app-links">{iosUpiApps.map(({ name, prefix }) => (
        <a key={name} className="button button-outline" href={prefix + paymentQuery} onClick={playPaymentSweep}>{name}</a>
      ))}</div>
    </section>}
    {handoff && <p role="status">Complete payment in your UPI app. You can also scan the QR below.</p>}
    <p>Payment note <strong>{shop.id.slice(0, 8).toUpperCase()}</strong></p>
    <details className="upi-qr" open>
      <summary><QrCode size={18} /> Scan with any UPI app</summary>
      <img src={payment.qr_data_url?.startsWith("data:image/png;base64,") ? payment.qr_data_url : payment.qr_url} width={240} height={240} alt={`UPI QR code to pay ${amount} to ${shop.shop_name}`} />
    </details>
  </div>;
}
