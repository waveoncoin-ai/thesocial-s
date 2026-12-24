"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ChevronRight, CircleUserRound, FileText, LogOut } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, formatIndianPhone } from "@/lib/api";
import { usePwaInstall } from "@/lib/pwa";
import { setSessionUser, useUser } from "@/lib/queries";
import { isStaffRole, roleHomePath, staffRoutes } from "@/lib/staff-routes";
import { PageTitle, Pending, Problem } from "./shared";
import { Button } from "./ui/button";
import { LegalConsentPanel } from "./legal";

const identityLabels = {
  customer: "Customer",
  shop_admin: "Shop Admin",
  super_admin: "Super Admin",
};

export function AccountSettings() {
  const user = useUser();
  const client = useQueryClient();
  const router = useRouter();
  const { installed, canInstall, promptInstall } = usePwaInstall();
  const [installHelp, setInstallHelp] = useState(false);
  const [fullName, setFullName] = useState("");
  const logout = useMutation({
    mutationFn: (role?: string | null) => api("/auth/logout", "POST").then(() => role),
    onSuccess: async (role) => {
      try {
        localStorage.removeItem("tiffin-customer-name");
        localStorage.removeItem("tiffin-customer-phone");
      } catch { /* Ignore storage restrictions. */ }
      await setSessionUser(client, null);
      if (isStaffRole(role)) {
        router.replace(staffRoutes[role]);
      }
    },
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem("tiffin-customer-name");
      if (saved) setFullName(saved);
    } catch { /* Ignore storage restrictions. */ }
  }, []);

  const identity = user.data;
  let profile;
  if (user.isPending) profile = <Pending label="Loading your account." />;
  else if (user.error) profile = <Problem message={user.error.message} retry={() => user.refetch()} />;
  else if (identity) profile = <section className="surface account-panel" aria-label="Signed-in account">
    <div className="account-identity">
      <span className="empty-icon"><CircleUserRound size={24} aria-hidden="true" /></span>
      <div>
        <h2>{identity.name || fullName || identityLabels[identity.role]}</h2>
        <p>{[formatIndianPhone(identity.phone), identity.email].filter(Boolean).join(" · ")}</p>
      </div>
    </div>
    <Button variant="outline" onClick={() => logout.mutate(identity?.role)} disabled={logout.isPending}>
      <LogOut size={17} aria-hidden="true" /> {logout.isPending ? "Signing out…" : "Sign out"}
    </Button>
    {logout.error && <Problem message={logout.error.message} />}
  </section>;
  else profile = <section className="surface account-panel">
    <h2>Sign in to your account</h2>
    <p>Sign in to manage your account and track orders.</p>
    <Link href="/login?next=account" className="button button-primary">Sign in</Link>
  </section>;

  const backHref = user.isPending ? undefined : roleHomePath(identity?.role);

  return <div className="account-screen stack">
    <PageTitle title="Account settings" back={backHref} />
    {profile}
    {identity?.role === "customer" && <LegalConsentPanel user={identity} />}
    <section className="surface account-links" aria-label="Policies and support">
      <Link href="/legal"><FileText size={18} aria-hidden="true" /> Legal & policies <ChevronRight size={16} aria-hidden="true" /></Link>
    </section>
    {!installed && <section className="surface account-links" aria-label="Account shortcuts">
      <button
        type="button"
        aria-expanded={canInstall ? undefined : installHelp}
        onClick={async () => {
          if (canInstall) {
            const outcome = await promptInstall();
            if (outcome !== "unavailable") return;
          }
          setInstallHelp(open => !open);
        }}
      >
        <ArrowDownToLine size={18} aria-hidden="true" /> Install app <ChevronRight size={16} aria-hidden="true" />
      </button>
      {installHelp && <p className="account-install-help">On Android Chrome, open the ⋮ browser menu and choose Install app or Add to Home screen (HTTPS required over LAN). On iPhone Safari, open Share and choose Add to Home Screen.</p>}
    </section>}
  </div>;
}
