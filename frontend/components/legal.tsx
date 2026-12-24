"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FileText, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { api, type User } from "@/lib/api";
import { LEGAL_VERSION, legalContacts, legalPages, legalPayload } from "@/lib/legal";
import { navigateStorefront } from "@/lib/storefront-navigation";
import { PageTitle, Problem } from "./shared";
import { PaletteGlassButton } from "./ui/palette-glass-button";

function PolicyLink({ href, children, separate = false }: { href: string; children: ReactNode; separate?: boolean }) {
  return <Link href={href} prefetch={false} target={separate ? "_blank" : undefined} rel={separate ? "noopener noreferrer" : undefined}
    onNavigate={separate ? undefined : event => navigateStorefront(event, href)}>{children}</Link>;
}

export function LegalFooter() {
  return <footer className="legal-footer" aria-label="Legal and support">
    <nav aria-label="Policies">{legalPages.map(page => <PolicyLink key={page.href} href={page.href}>{page.title}</PolicyLink>)}</nav>
    <small>The Social&apos;s · Food court ordering</small>
  </footer>;
}

export function LegalCheckbox({ checked, onChange, disabled = false }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return <div className="legal-consent">
    <input id={id} type="checkbox" required checked={checked} onChange={event => onChange(event.currentTarget.checked)} disabled={disabled}
      aria-labelledby={`${id}-label`} />
    <div>
      <span id={`${id}-label`}><label htmlFor={id}>I agree to the </label><PolicyLink href="/terms-and-conditions" separate>Terms and Conditions</PolicyLink> and acknowledge the <PolicyLink href="/privacy-policy" separate>Privacy Policy</PolicyLink>.</span>
      <small>Includes the <PolicyLink href="/refund-policy" separate>Cancellation & Refund Policy</PolicyLink> and <PolicyLink href="/pickup-policy" separate>Order & Pickup Policy</PolicyLink>.</small>
    </div>
  </div>;
}

export function LegalConsentPanel({ user }: { user: User }) {
  const client = useQueryClient();
  const [checked, setChecked] = useState(false);
  const accept = useMutation({
    mutationFn: () => api<User>("/auth/legal-acceptance", "POST", legalPayload(checked)),
    onSuccess: async updated => {
      await client.cancelQueries({ queryKey: ["user"] });
      const current = client.getQueryData<User | null>(["user"]);
      if (current?.id && current.id === updated.id) client.setQueryData(["user"], updated);
      else void client.invalidateQueries({ queryKey: ["user"] });
    },
  });
  if (user.role !== "customer" || (user.legal_version === LEGAL_VERSION && user.legal_accepted_at)) return null;
  return <section className="surface legal-accept-panel stack" aria-label="Updated policies">
    <span className="empty-icon"><ShieldCheck size={24} /></span>
    <h2>Review our policies</h2>
    <p>Before placing a new order, please review and accept our current terms. Your previous orders are still available.</p>
    <form className="stack" onSubmit={event => { event.preventDefault(); if (checked && !accept.isPending) accept.mutate(); }}>
      <LegalCheckbox checked={checked} onChange={setChecked} disabled={accept.isPending} />
      {accept.error && <Problem message={accept.error.message} />}
      <PaletteGlassButton type="submit" lightweight className="wide" disabled={!checked || accept.isPending}>
        {accept.isPending ? "Saving acceptance…" : "Accept and continue"}
      </PaletteGlassButton>
    </form>
  </section>;
}

function ContactDetails() {
  const rows = [
    ["Registered operator", legalContacts.operator], ["Business address", legalContacts.address],
    ["Customer support email", legalContacts.email], ["Customer support phone", legalContacts.phone],
    ["Grievance officer", legalContacts.grievanceName], ["Grievance email", legalContacts.grievanceEmail],
    ["Grievance phone", legalContacts.grievancePhone],
  ];
  return <dl className="legal-contact-details">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "To be provided by the operator"}</dd></div>)}</dl>;
}

function PolicySection({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2>{title}</h2>{children}</section>;
}

function Terms() {
  return <>
    <p>These terms describe how to use The Social&apos;s food court ordering service. Please read them before signing in or placing an order.</p>
    <PolicySection title="1. Our service"><p>The Social&apos;s displays menus from participating food counters and lets customers submit orders for collection at the food court. Each shop is responsible for preparing its food and fulfilling its orders. The service is operated by the business identified on our <PolicyLink href="/contact">Contact & Grievance page</PolicyLink>.</p></PolicySection>
    <PolicySection title="2. Account and eligibility"><p>Provide accurate account and contact details and keep your email verification codes private. Use the service only for lawful purposes. A customer under 18 should have a parent or guardian place the order on their behalf; children should not create an account independently.</p></PolicySection>
    <PolicySection title="3. Ordering and pricing"><p>Review the shop, items, quantities, options, offers and total before placing an order. Prices are shown in Indian rupees. Shop availability or prices can change before checkout; the final order total is validated by the server. A submitted order is subject to the shop&apos;s acceptance and availability.</p></PolicySection>
    <PolicySection title="4. Payment"><p>Pay cash at the counter or, where enabled, use the order&apos;s UPI QR/link to pay the shop directly. The Social&apos;s does not collect or settle UPI funds on the shop&apos;s behalf. The shop must confirm receipt before a paid UPI order is accepted. Do not pay a second time while awaiting confirmation.</p></PolicySection>
    <PolicySection title="5. Food and collection"><p>Collect your order at the named shop when it is marked ready. Menus are intended to be vegetarian; ask the shop directly about ingredients, allergens, dietary restrictions or cross-contact before ordering. See the <PolicyLink href="/pickup-policy">Order & Pickup Policy</PolicyLink>.</p></PolicySection>
    <PolicySection title="6. Cancellations and refunds"><p>Cancellation and refund requests are handled by the relevant shop case by case, subject to your applicable statutory consumer rights. See the <PolicyLink href="/refund-policy">Cancellation & Refund Policy</PolicyLink> for the process.</p></PolicySection>
    <PolicySection title="7. Acceptable use and access"><p>Do not impersonate others, submit fraudulent orders or payments, misuse account access, or interfere with the service. Access may be limited for security, maintenance or abuse prevention. Such limitations do not remove your right to seek resolution for an existing order.</p></PolicySection>
    <PolicySection title="8. Consumer rights and changes"><p>Nothing in these terms excludes rights, remedies or liability that cannot lawfully be excluded under applicable Indian law. We may update the policies and request fresh acceptance when a new version is published. For concerns, use the <PolicyLink href="/contact">Contact & Grievance page</PolicyLink>.</p></PolicySection>
  </>;
}

function Privacy() {
  return <>
    <p>This notice explains the personal information used by The Social&apos;s for food court ordering, account security and order support.</p>
    <PolicySection title="Information we collect"><ul><li>Name, email address and mobile number supplied at sign-in; email is verified by a one-time code.</li><li>Cart contents, customisation notes, order history, prices, shop, order status and payment-confirmation records.</li><li>Session identifiers, security and rate-limit records; verification codes are handled for authentication.</li><li>Browser notification subscriptions and preferences if you choose to enable notifications.</li></ul><p>Do not enter UPI PINs, card details, passwords or other sensitive information in order notes. The app does not ask for your UPI PIN or access your bank account.</p></PolicySection>
    <PolicySection title="Why the information is used"><p>We use it to verify your account, maintain your cart, process and track orders, let the shop contact you about collection, support disputes, deliver requested alerts and protect the service from fraud and abuse. Optional browser notifications can be turned off separately.</p></PolicySection>
    <PolicySection title="Who receives information"><p>The relevant shop receives information needed to fulfil the order, including the order details, customer name and supplied mobile number. Authorised administrators may access records needed to run the food court, support orders and review security. Hosting, database and sign-in email service providers process information to operate the service; browser push services deliver subscribed alerts. UPI payments are completed through the customer&apos;s payment app and bank and are subject to their own privacy terms.</p><p>Information may also be disclosed when legally required or necessary to resolve a security incident or dispute. Infrastructure may process information outside India, subject to applicable requirements.</p></PolicySection>
    <PolicySection title="Storage and security"><p>Account and order records are stored in the service database. Session cookies and browser storage help maintain sign-in and cart continuity. Access is restricted by account roles; no internet service can guarantee absolute security. We retain records as needed for operation, security, legal requirements and dispute resolution, and review retention and deletion requests accordingly.</p></PolicySection>
    <PolicySection title="Your choices and rights"><p>You can sign out, clear local browser data and disable notification permissions. To request access, correction, deletion, withdrawal of consent where relevant, or other applicable data rights, contact the operator through the <PolicyLink href="/contact">Contact & Grievance page</PolicyLink>. Certain records may need to be retained as required by law or to resolve an outstanding transaction. Withdrawing information required for ordering may prevent further orders.</p></PolicySection>
    <PolicySection title="Children and updates"><p>The service is intended for independent use by adults; a parent or guardian should place orders for a child. This notice may be updated as the service changes. The current version is shown above.</p></PolicySection>
  </>;
}

function Refund() {
  return <>
    <p>Each participating shop handles cancellation and refund requests case by case. Your statutory consumer rights always apply.</p>
    <PolicySection title="Requesting a cancellation"><p>If you need to cancel, contact the relevant shop as soon as possible with your order number. Whether a discretionary cancellation can be accommodated depends on the order&apos;s status and food preparation. The app does not currently provide an automatic cancellation button.</p></PolicySection>
    <PolicySection title="Paid UPI orders"><p>UPI payments go directly to the selected shop. If money is debited but the order still shows awaiting payment, do not pay again until the shop has checked its payment records. Provide the order number and transaction reference through an appropriate support channel if requested; never share your UPI PIN or OTP.</p></PolicySection>
    <PolicySection title="Refunds and order problems"><p>For missing, incorrect, unavailable or unsatisfactory food, duplicate payments, or an order the shop cannot fulfil, contact the shop promptly. The shop assesses the request and arranges any required or agreed refund through an appropriate payment method. Timing depends on the shop&apos;s resolution and the applicable bank or payment provider. This policy does not limit refunds or other remedies required under consumer law.</p></PolicySection>
    <PolicySection title="Escalation"><p>If the shop cannot resolve the issue, contact the food court operator or grievance officer listed on the <PolicyLink href="/contact">Contact & Grievance page</PolicyLink>. Where appropriate, you may also raise a payment dispute with your UPI app or bank.</p></PolicySection>
  </>;
}

function Pickup() {
  return <>
    <p>The Social&apos;s is a food court pickup service. The website does not offer shipping or home delivery.</p>
    <PolicySection title="Placing an order"><p>Select a shop, review its cart and choose the available payment method. Orders from different shops are placed separately. For UPI, pay only the amount and recipient shown for that shop; for cash, pay at its counter.</p></PolicySection>
    <PolicySection title="Order status"><p>Track your order in the Orders section. A pending UPI order requires the shop to verify receipt. Once the shop accepts it, the shop prepares and marks the order ready. An order number or notification alone does not guarantee a particular preparation time.</p></PolicySection>
    <PolicySection title="Collection"><p>When your order is marked ready, go to the named shop and show the order details if requested. Check the items at collection and inform the shop about any discrepancy. If you cannot collect, contact the shop promptly.</p></PolicySection>
    <PolicySection title="Availability"><p>Opening hours, menu availability and preparation depend on each participating shop. For unavailable or unfulfilled orders, see the <PolicyLink href="/refund-policy">Cancellation & Refund Policy</PolicyLink>.</p></PolicySection>
  </>;
}

function Cookies() {
  return <>
    <p>This policy explains the browser storage used to keep the food ordering service working.</p>
    <PolicySection title="Cookies"><p>Session cookies identify a signed-in session; cart cookies let the server locate your cart. They support essential functionality and are not a substitute for payment confirmation. Signing out ends the current session.</p></PolicySection>
    <PolicySection title="Device storage"><p>The app may remember the name and phone number you entered, checkout retry keys, display or notification preferences, and installed-app resources on your device. Checkout retry keys help prevent duplicate orders. A service worker enables app resources and optional push notifications.</p></PolicySection>
    <PolicySection title="Managing storage"><p>You can clear site data or block cookies using your browser settings. This may sign you out, remove remembered preferences or affect checkout. You can disable push notifications from the app or browser. See our <PolicyLink href="/privacy-policy">Privacy Policy</PolicyLink> for personal information and contact rights.</p></PolicySection>
  </>;
}

function Contact() {
  return <>
    <p>For food or payment issues, speak to the shop shown on your order. For unresolved issues, account and privacy requests, contact the food court operator.</p>
    <PolicySection title="Business and support details"><ContactDetails /></PolicySection>
    <PolicySection title="How to raise a complaint"><p>Include your order number, shop name, date and a description of the issue. Avoid sharing verification codes, UPI PINs or full bank credentials. The grievance process should acknowledge consumer complaints within 48 hours and resolve them within one month, in accordance with applicable e-commerce rules.</p><p>For independent consumer assistance, visit the official <a href="https://consumerhelpline.gov.in/" target="_blank" rel="noopener noreferrer">National Consumer Helpline</a>.</p></PolicySection>
  </>;
}

export function LegalScreen({ path }: { path: string }) {
  const page = legalPages.find(item => item.href === path);
  if (!page) return <div className="stack legal-screen">
    <PageTitle title="Legal & Policies" back="/shops" />
    <section className="surface account-links" aria-label="Legal documents">
      {legalPages.map(item => <PolicyLink key={item.href} href={item.href}><FileText size={18} aria-hidden="true" />{item.title}<ChevronRight size={16} aria-hidden="true" /></PolicyLink>)}
    </section>
  </div>;
  const content = path === "/terms-and-conditions" ? <Terms /> : path === "/privacy-policy" ? <Privacy />
    : path === "/refund-policy" ? <Refund /> : path === "/pickup-policy" ? <Pickup />
    : path === "/cookie-policy" ? <Cookies /> : <Contact />;
  return <div className="stack legal-screen">
    <PageTitle title={page.title} back="/legal" />
    <article className="surface legal-document"><p className="legal-version">Version: {LEGAL_VERSION}</p>{content}</article>
  </div>;
}
