"use client";

import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sweepFrom, sweepPage } from "./liquid-glass/glass-sweep";
import styles from "./order-accepted-sweep.module.css";

const green = ["#07543a", "#13a86a", "#52df98", "#c5ffd9"];
const displayTime = 2800;

export function OrderAcceptedSweep({ onFinish }: { onFinish: () => void }) {
  const screen = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    function showWhenVisible() {
      if (document.visibilityState !== "visible") return;
      setVisible(true);
      document.removeEventListener("visibilitychange", showWhenVisible);
    }
    document.addEventListener("visibilitychange", showWhenVisible);
    showWhenVisible();
    return () => document.removeEventListener("visibilitychange", showWhenVisible);
  }, []);

  useEffect(() => {
    const overlay = screen.current;
    const source = card.current;
    if (!visible || !overlay || !source) return;
    // Keep the confirmation above any open sheet without moving focus.
    if (typeof overlay.showPopover === "function" && !overlay.matches(":popover-open")) overlay.showPopover();
    const frame = window.requestAnimationFrame(() => {
      const played = sweepPage({
        ...sweepFrom(source, "center"), colors: green,
        tune: { gather: 230, snap: 170, run: 1050 },
        work: Promise.resolve(),
        change: () => {},
      });
      if (!played) setFallback(true);
    });
    const timer = window.setTimeout(onFinish, displayTime);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [visible, onFinish]);

  if (!visible) return null;

  return createPortal(
    <div ref={screen} popover="manual" className={styles.screen} role="status" aria-label="Order accepted" aria-atomic="true"
      style={{ animationDuration: `${displayTime}ms` }}
      data-fallback={fallback ? "" : undefined} data-glass-skip>
      <div ref={card} className={styles.card}>
        <span className={styles.check}><Check size={28} strokeWidth={2.6} aria-hidden="true" /></span>
        <p>Order accepted</p>
      </div>
    </div>,
    document.body,
  );
}
