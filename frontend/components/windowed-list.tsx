"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Row = { id: string };
type Props<T extends Row> = {
  items: T[];
  estimate: number;
  children: (item: T) => ReactNode;
};

// Window in small blocks so cards can wrap and change height independently.
function Block<T extends Row>({ items, estimate, children, first }: Props<T> & { first: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  const [visible, setVisible] = useState(first);
  const [focused, setFocused] = useState(false);
  const mounted = visible || focused;
  useEffect(() => {
    if (!window.IntersectionObserver || !window.ResizeObserver) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: "900px 0px",
    });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const block = ref.current;
    if (!mounted || !block || !window.ResizeObserver) return;
    const measure = () => { height.current = block.offsetHeight; };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(block);
    return () => observer.disconnect();
  }, [mounted, items.length]);
  return <div ref={ref} className="list-block"
    onFocusCapture={() => setFocused(true)}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
    style={mounted ? undefined : { height: height.current || items.length * estimate }}>
    {mounted && items.map(children)}
  </div>;
}

export function WindowedList<T extends Row>({ items, estimate, children }: Props<T>) {
  const [all, setAll] = useState(false);
  if (items.length <= 30 || all) return <>{items.map(children)}</>;
  const blocks = [];
  for (let i = 0; i < items.length; i += 8) {
    blocks.push(<Block key={items[i].id} first={i === 0} estimate={estimate}
      items={items.slice(i, i + 8)}>{children}</Block>);
  }
  return <>
    <button type="button" className="text-button show-list" onClick={() => setAll(true)}>
      Show all {items.length} at once
    </button>
    {blocks}
  </>;
}
