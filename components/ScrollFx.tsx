"use client";

import { useEffect } from "react";

/**
 * Small scroll effects for the marketing pages.
 *
 * - Elements marked with data-reveal fade up as they come into view.
 * - The sticky nav gets a soft shadow once the page moves.
 * - A thin bar at the very top shows how far down the page you are.
 *
 * Content is only hidden once this component is mounted, so a page still
 * reads fine if scripts do not run. Reduced motion turns it all off.
 */
export default function ScrollFx() {
  useEffect(() => {
    const html = document.documentElement;
    const items = Array.from(
      document.querySelectorAll<HTMLElement>("[data-reveal]"),
    );
    const calm =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    let io: IntersectionObserver | null = null;

    if (calm || !("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("in"));
    } else {
      html.classList.add("fx-ready");
      io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.classList.add("in");
            io?.unobserve(entry.target);
          }
        },
        { rootMargin: "0px 0px -6% 0px", threshold: 0.06 },
      );
      items.forEach((el) => io?.observe(el));
    }

    const nav = document.querySelector<HTMLElement>(".nav-shell");
    const bar = document.querySelector<HTMLElement>(".scroll-progress");
    let frame = 0;

    const paint = () => {
      frame = 0;
      const y = window.scrollY || 0;
      nav?.classList.toggle("scrolled", y > 8);
      if (bar) {
        const room = html.scrollHeight - window.innerHeight;
        const pct = room > 0 ? Math.min(1, y / room) : 0;
        bar.style.transform = `scaleX(${pct})`;
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };

    paint();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    return () => {
      io?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      html.classList.remove("fx-ready");
    };
  }, []);

  return <div className="scroll-progress" aria-hidden="true" />;
}
