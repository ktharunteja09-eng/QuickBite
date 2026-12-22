import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { STORAGE_KEYS } from "../config";

export type AppTheme = "default" | "christmas";

interface ThemeContextValue {
  theme: AppTheme;
  isChristmas: boolean;
  toggleTheme: () => void;
  setTheme: (theme: AppTheme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isHolidayWindow(now: Date = new Date()): boolean {
  const month = now.getMonth(); // 0 = Jan, 11 = Dec
  const day = now.getDate();
  return month === 11 || (month === 0 && day === 1);
}

function parseStoredTheme(raw: string | null): AppTheme | null {
  if (raw === "christmas" || raw === "1" || raw === "true") return "christmas";
  if (raw === "default" || raw === "0" || raw === "false") return "default";
  return null;
}

function readInitialTheme(): AppTheme {
  if (typeof window !== "undefined") {
    try {
      const saved = parseStoredTheme(window.localStorage.getItem(STORAGE_KEYS.THEME));
      if (saved) return saved;
      // Migrate legacy storage key once if present.
      const legacy = parseStoredTheme(window.localStorage.getItem("quickbite_theme"));
      if (legacy) return legacy;
    } catch {
      // Ignore storage access failures.
    }
  }
  return isHolidayWindow() ? "christmas" : "default";
}

function applyThemeToDom(theme: AppTheme): void {
  if (typeof document === "undefined") return;
  if (theme === "christmas") {
    document.documentElement.dataset.theme = "christmas";
  } else {
    delete document.documentElement.dataset.theme;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>(readInitialTheme);

  useEffect(() => {
    applyThemeToDom(theme);
    try {
      window.localStorage.setItem(STORAGE_KEYS.THEME, theme === "christmas" ? "1" : "0");
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
  }, [theme]);

  const setTheme = useCallback((next: AppTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === "christmas" ? "default" : "christmas"));
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        isChristmas: theme === "christmas",
        toggleTheme,
        setTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
