/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "var(--bg-page)",
        hero: "var(--bg-hero)",
        surface: "var(--bg-card)",
        subtle: "var(--border-subtle)",
        ink: "var(--text-primary)",
        muted: "var(--text-muted)",
        star: "var(--star-rating)",
        veg: "var(--veg)",
        nonveg: "var(--non-veg)",
        brand: {
          50: "var(--brand-tint)",
          100: "var(--brand-tint)",
          200: "#F6D4BC",
          500: "var(--brand-primary)",
          600: "var(--brand-primary)",
          700: "var(--brand-primary-hover)",
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', "system-ui", "-apple-system", "sans-serif"],
      },
      boxShadow: {
        card: "0 1px 3px rgba(35, 29, 25, 0.06), 0 1px 2px rgba(35, 29, 25, 0.04)",
        lift: "0 12px 28px -6px rgba(35, 29, 25, 0.09), 0 6px 10px -6px rgba(35, 29, 25, 0.04)",
      },
    },
  },
  plugins: [],
};
