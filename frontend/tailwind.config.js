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
        festive: "var(--accent-festive)",
        gold: "var(--gold-decorative)",
        footer: {
          bg: "var(--footer-bg)",
          text: "var(--footer-text)",
          muted: "var(--footer-muted)",
          border: "var(--footer-border)",
        },
        brand: {
          50: "var(--brand-tint)",
          100: "var(--brand-tint)",
          200: "var(--brand-border)",
          500: "var(--brand-primary)",
          600: "var(--brand-primary)",
          700: "var(--brand-primary-hover)",
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans Variable"', '"Plus Jakarta Sans"', "system-ui", "sans-serif"],
        display: ['"Bricolage Grotesque Variable"', '"Bricolage Grotesque"', "system-ui", "sans-serif"],
      },
      borderRadius: {
        sm: "var(--radius-sm)",
        md: "var(--radius-md)",
        lg: "var(--radius-lg)",
        xl: "var(--radius-xl)",
        pill: "var(--radius-pill)",
      },
      boxShadow: {
        card: "var(--shadow-card)",
        "card-hover": "var(--shadow-card-hover)",
        lift: "var(--shadow-card-hover)",
        float: "var(--shadow-float)",
      },
    },
  },
  plugins: [],
};
