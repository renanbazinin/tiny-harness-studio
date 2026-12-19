import { Moon, Sun } from "lucide-react";
import { useState } from "react";

export function ThemeToggle({ light = "Switch to light mode", dark = "Switch to dark mode" }) {
  const [isLight, setLight] = useState(() => typeof document !== "undefined" && document.documentElement?.dataset?.theme === "light");
  const label = isLight ? dark : light;
  function toggle() {
    const next = isLight ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    setLight(!isLight);
    try {
      localStorage.setItem("tiny-harness.theme.v1", next);
    } catch { /* Keep the choice for this visit. */ }
  }
  return <button type="button" className="studio-theme" aria-label={label} title={label} onClick={toggle}>
    {isLight ? <Moon size={17} aria-hidden /> : <Sun size={18} aria-hidden />}
  </button>;
}
