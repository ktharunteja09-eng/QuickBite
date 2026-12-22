import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SnowfallOverlay } from "../components/Snowfall";
import { STORAGE_KEYS } from "../config";
import { ThemeProvider, useTheme } from "../context/ThemeContext";

function ThemeProbe({ initialRoute = "/" }: { initialRoute?: string }) {
  const { isChristmas, toggleTheme } = useTheme();
  return (
    <MemoryRouter initialEntries={[initialRoute]}>
      <SnowfallOverlay />
      <button type="button" onClick={toggleTheme}>
        Toggle ({isChristmas ? "on" : "off"})
      </button>
    </MemoryRouter>
  );
}

describe("Christmas theme & SnowfallOverlay", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("persists Festive Snow Mode under qb_christmas_theme in localStorage", () => {
    expect(STORAGE_KEYS.THEME).toBe("qb_christmas_theme");
    localStorage.setItem("qb_christmas_theme", "0");

    const { unmount } = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByRole("button", { name: "Toggle (off)" })).toBeInTheDocument();
    expect(screen.queryByTestId("snowfall-canvas")).not.toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: "Toggle (off)" }));
    expect(screen.getByRole("button", { name: "Toggle (on)" })).toBeInTheDocument();
    expect(localStorage.getItem("qb_christmas_theme")).toBe("1");
    expect(document.documentElement.dataset.theme).toBe("christmas");
    expect(screen.getByTestId("snowfall-canvas")).toBeInTheDocument();

    unmount();

    // Remounting preserves persisted "1" state.
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByRole("button", { name: "Toggle (on)" })).toBeInTheDocument();
    expect(screen.getByTestId("snowfall-canvas")).toBeInTheDocument();
  });

  it("disables SnowfallOverlay when prefers-reduced-motion matches", () => {
    localStorage.setItem("qb_christmas_theme", "1");
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      })),
    );

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.queryByTestId("snowfall-canvas")).not.toBeInTheDocument();
  });

  it("hides SnowfallOverlay on operational partner and rider routes", () => {
    localStorage.setItem("qb_christmas_theme", "1");

    render(
      <ThemeProvider>
        <ThemeProbe initialRoute="/restaurant" />
      </ThemeProvider>,
    );

    expect(screen.queryByTestId("snowfall-canvas")).not.toBeInTheDocument();
  });
});
