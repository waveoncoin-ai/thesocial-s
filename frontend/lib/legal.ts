// Keep the policy release in sync with backend/app/legal.py.
export const LEGAL_VERSION = "2026-12-24";

export const legalPages = [
  { href: "/terms-and-conditions", title: "Terms and Conditions" },
  { href: "/privacy-policy", title: "Privacy Policy" },
  { href: "/refund-policy", title: "Cancellation & Refund Policy" },
  { href: "/pickup-policy", title: "Order & Pickup Policy" },
  { href: "/cookie-policy", title: "Cookie & Storage Policy" },
  { href: "/contact", title: "Contact & Grievance" },
] as const;

const aliases: Record<string, string> = {
  "/terms": "/terms-and-conditions", "/privacy": "/privacy-policy",
  "/cancellation-policy": "/refund-policy", "/shipping-policy": "/pickup-policy",
  "/contact-us": "/contact",
};

export function legalPath(path: string) {
  const canonical = aliases[path] ?? path;
  return canonical === "/legal" || legalPages.some(page => page.href === canonical) ? canonical : null;
}

// Public business contact information only. Never include private credentials.
export const legalContacts = {
  operator: process.env.NEXT_PUBLIC_LEGAL_OPERATOR_NAME?.trim(),
  address: process.env.NEXT_PUBLIC_LEGAL_BUSINESS_ADDRESS?.trim(),
  email: process.env.NEXT_PUBLIC_LEGAL_SUPPORT_EMAIL?.trim(),
  phone: process.env.NEXT_PUBLIC_LEGAL_SUPPORT_PHONE?.trim(),
  grievanceName: process.env.NEXT_PUBLIC_LEGAL_GRIEVANCE_NAME?.trim(),
  grievanceEmail: process.env.NEXT_PUBLIC_LEGAL_GRIEVANCE_EMAIL?.trim(),
  grievancePhone: process.env.NEXT_PUBLIC_LEGAL_GRIEVANCE_PHONE?.trim(),
};

export const legalPayload = (accepted: boolean) => ({ accepted_legal: accepted, legal_version: LEGAL_VERSION });
