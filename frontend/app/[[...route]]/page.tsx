import { notFound, redirect } from "next/navigation";
import { Platform } from "@/components/platform";
import { staffRoutes } from "@/lib/staff-routes";

export default async function Page({ params }: { params: Promise<{ route?: string[] }> }) {
  const route = (await params).route ?? [];
  if (!route.length) redirect("/shops");
  const [section] = route;
  if (section === "admin" || section === "super-admin") notFound();
  const path = route.length === 1 ? `/${section}` : undefined;
  const staffRole = path === staffRoutes.shop_admin ? "shop_admin" : path === staffRoutes.super_admin ? "super_admin" : undefined;
  return <Platform staffRole={staffRole} />;
}
