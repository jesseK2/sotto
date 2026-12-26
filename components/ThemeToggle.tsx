"use client";

import { useEffect, useState } from "react";

/**
 * One button, two themes. The label says what you get, not what you have, so
 * "Light" on a dark page means "switch me to the white background".
 */
export default function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    const current =
      document.documentElement.dataset.theme === "light" ? "light" : "dark";
    setTheme(current);
  }, []);

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("sotto-theme", next);
    } catch {
      /* private mode */
    }
  }

  const next = theme === "dark" ? "Light" : "Dark";
  return (
    <button
      type="button"
      className="btn theme-toggle"
      onClick={toggle}
      aria-label={`Switch to the ${next.toLowerCase()} background`}
      title={`${next} background`}
      aria-pressed={theme === "light"}
    >
      <span className="theme-toggle-icon" aria-hidden="true">
        {theme === "dark" ? "☀" : "☾"}
      </span>
      <span className="theme-toggle-label">{next}</span>
    </button>
  );
}
