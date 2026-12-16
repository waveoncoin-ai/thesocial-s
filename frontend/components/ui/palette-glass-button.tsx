"use client";

import { Button as UiButton } from "@ui-sdk/react/button";
import { useCallback } from "react";
import { GlassButton, type GlassButtonProps } from "../liquid-glass/glass-button";

type Props = Omit<GlassButtonProps, "material" | "tint" | "ref"> & {
  tone?: "primary" | "secondary";
  lightweight?: boolean;
};

export function PaletteGlassButton({
  tone = "primary",
  size = "lg",
  pull = false,
  lightweight = false,
  className = "",
  children,
  icon,
  iconPosition = "end",
  type = "button",
  ...props
}: Props) {
  const observePalette = useCallback((host: HTMLButtonElement | null) => {
    const palette = host?.closest("[data-glass-palette]");
    if (!host || !palette) return;
    // Festival colours are inherited CSS variables. Ask the glass renderer to
    // sample them again when the storefront or Appearance preview changes.
    const observer = new MutationObserver(() => host.dispatchEvent(new Event("glass-measure")));
    observer.observe(palette, { attributes: true, attributeFilter: ["style"] });
    return () => observer.disconnect();
  }, []);

  if (lightweight && !props.asChild) {
    return (
      <UiButton
        {...props}
        type={type}
        className={`button palette-glass-button palette-glass-${tone} ${className}`}
      >
        {icon && iconPosition === "start" && icon}
        {children}
        {icon && iconPosition === "end" && icon}
      </UiButton>
    );
  }

  return (
    <GlassButton
      {...props}
      type={type}
      icon={icon}
      iconPosition={iconPosition}
      ref={observePalette}
      material="tinted"
      size={size}
      pull={pull}
      className={`button palette-glass-button palette-glass-${tone} ${className}`}
    >
      {children}
    </GlassButton>
  );
}
