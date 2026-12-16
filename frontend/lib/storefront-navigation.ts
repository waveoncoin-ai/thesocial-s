import { House, ReceiptText, ShoppingBag, Store } from "lucide-react";

export const storefrontNavigation = [
  { title: "Home", href: "/", icon: House },
  { title: "Shop", href: "/shops", icon: Store },
  { title: "Cart", href: "/cart", icon: ShoppingBag },
  { title: "Orders", href: "/orders", icon: ReceiptText },
];

export function navigateStorefront(event: { preventDefault: () => void }, href: string) {
  // These sections render from the URL and share the storefront's cart state.
  event.preventDefault();
  if (window.location.pathname + window.location.search !== href) {
    window.history.pushState(null, "", href);
  }
  window.scrollTo(0, 0);
}
