import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

/** How far outside the scroll area a file starts rendering, so it is ready before it scrolls in. */
const PRELOAD_MARGIN_PX = 600;

/**
 * Renders `children` once the box comes near the visible part of `scrollRef`, and keeps them
 * after that. Until then it holds `placeholder` at about the height the diff will have, so the
 * scrollbar stays steady. A diff of dozens of files is highlighted a few at a time as they
 * scroll in, instead of all at once on the main thread when the panel opens.
 */
export function LazyInView({
  scrollRef,
  placeholder,
  children,
}: {
  scrollRef: RefObject<HTMLElement | null>;
  placeholder: ReactNode;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (shown || !el) return;
    if (typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShown(true);
      },
      { root: scrollRef.current, rootMargin: `${PRELOAD_MARGIN_PX}px 0px` },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown, scrollRef]);

  return <div ref={box}>{shown ? children : placeholder}</div>;
}
