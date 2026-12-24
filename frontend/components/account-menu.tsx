"use client";

import { ArrowDownToLine, Ellipsis, FileText, LayoutDashboard, ReceiptText, Settings, Tag } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuItem,
  GlassMenuSeparator,
  GlassMenuTrigger,
} from "@/components/liquid-glass/glass-menu";
import { usePwaInstall } from "@/lib/pwa";
import { useUser } from "@/lib/queries";
import { isStaffRole, roleHomePath, staffRoutes } from "@/lib/staff-routes";
import { navigateStorefront } from "@/lib/storefront-navigation";

export function AccountMenu() {
  const router = useRouter();
  const path = usePathname();
  const user = useUser();
  const { canInstall, promptInstall } = usePwaInstall();
  const staffRole = isStaffRole(user.data?.role) ? user.data.role : undefined;

  return (
    <GlassMenu>
      <GlassMenuTrigger aria-label="Account" className="account-menu-trigger w-12 px-0">
        <Ellipsis aria-hidden="true" />
      </GlassMenuTrigger>
      <GlassMenuContent className="account-glass-menu" align="end">
        {staffRole && (
          <GlassMenuItem onSelect={() => router.push(roleHomePath(staffRole))}>
            <LayoutDashboard aria-hidden="true" /> Dashboard
          </GlassMenuItem>
        )}
        <GlassMenuItem onSelect={() => router.push("/account")}>
          <Settings aria-hidden="true" /> Account settings
        </GlassMenuItem>
        {!staffRole && (
          <GlassMenuItem onSelect={() => {
            // The public storefront already renders from the current URL.
            if (Object.values(staffRoutes).some(route => route === path)) router.push("/orders");
            else navigateStorefront({ preventDefault() {} }, "/orders");
          }}>
            <ReceiptText aria-hidden="true" /> My orders
          </GlassMenuItem>
        )}
        <GlassMenuItem onSelect={() => router.push("/legal")}>
          <FileText aria-hidden="true" /> Legal &amp; policies
        </GlassMenuItem>
        {canInstall && (
          <GlassMenuItem onSelect={() => void promptInstall()}>
            <ArrowDownToLine aria-hidden="true" /> Install app
          </GlassMenuItem>
        )}
        {!staffRole && (
          <>
            <GlassMenuSeparator />
            <GlassMenuItem onSelect={() => router.push("/offers")}>
              <Tag aria-hidden="true" /> Offers
            </GlassMenuItem>
          </>
        )}
      </GlassMenuContent>
    </GlassMenu>
  );
}
