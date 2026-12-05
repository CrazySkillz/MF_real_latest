import type { CSSProperties, ReactNode } from "react";

// Match the public website’s palette and sticky logo header on the app's account pages.
const brand = {
  background: "#fff8f3",
  card: "#ffffff",
  hero: "#fff4e5",
  text: "#241306",
  subtle: "#8b7357",
  orange: "#ea580c",
  border: "#fed7aa",
};

const colors = {
  "--background": brand.background,
  "--foreground": brand.text,
  "--card": brand.card,
  "--card-foreground": brand.text,
  "--border": brand.border,
  "--input": brand.border,
  "--muted": brand.hero,
  "--muted-foreground": brand.subtle,
  "--accent": brand.hero,
  "--accent-foreground": brand.text,
  "--primary": brand.orange,
  "--primary-foreground": brand.card,
  "--ring": brand.orange,
  "--radius": "0.5rem",
} as CSSProperties;

export const marketingClerkAppearance = {
  variables: {
    colorPrimary: brand.orange,
    colorBackground: brand.card,
    colorText: brand.text,
    borderRadius: "0.5rem",
    fontFamily: "Inter, system-ui, sans-serif",
  },
};

export function MarketingAccountLayout({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground" style={colors}>
      <header className="sticky top-0 z-50 border-b border-border backdrop-blur-md" style={{ background: "rgba(255, 248, 243, 0.92)" }}>
        <div className="mx-auto flex h-32 max-w-6xl items-center px-4 sm:h-36 sm:px-6">
          <a href="https://www.mimosaas.app/" className="flex min-w-0 items-center no-underline" aria-label="MimoSaaS home">
            <img src="/logo_fff8f3_bg_orange_fill.jpg" alt="MimoSaaS" className="h-24 w-auto max-w-full object-contain sm:h-28" />
          </a>
        </div>
      </header>
      <main className="flex-1" style={{ background: `linear-gradient(180deg, ${brand.hero} 0%, ${brand.background} 70%)` }}>
        {children}
      </main>
      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-6 gap-y-3 px-4 py-6 text-sm sm:px-6">
          {footer}
          <a href="https://www.mimosaas.app/privacy" className="text-muted-foreground hover:underline">Privacy Policy</a>
        </div>
      </footer>
    </div>
  );
}
