import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { GeistMono } from "geist/font/mono";
import "@fontsource-variable/inter/opsz.css";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { clientMessages } from "@/i18n/client-messages";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MotionProvider } from "@/components/motion/motion-provider";
import { Toaster } from "@/components/ui/toaster";
import { AmbientBackground } from "@/components/shell/ambient-background";
import { AppearanceProvider } from "@/components/appearance/appearance-provider";
import { BrowserConfig } from "@/components/runtime/browser-config";
import { paletteStyles } from "@/lib/ambient/css";
import {
  AMBIENT_COOKIE,
  DEFAULT_AMBIENT,
  DEFAULT_MOTION,
  DEFAULT_THEME,
  MOTION_COOKIE,
  SCHEME_SCRIPT,
  SIDEBAR_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
  sidebarWidth,
  GLASS_TONE_COOKIE,
  DEFAULT_GLASS_TONE,
  isGlassTone,
  type GlassTone,
  THEME_COOKIE,
  isAmbient,
  isMotion,
  isTheme,
  resolveScheme,
  themeColor,
  type SidebarState,
} from "@/lib/theme";
import "./globals.css";

/** The device's appearance choices (cookies), applied on the server so the first paint is right. */
async function appearance() {
  const jar = await cookies();
  const theme = jar.get(THEME_COOKIE)?.value;
  const ambient = jar.get(AMBIENT_COOKIE)?.value;
  const motion = jar.get(MOTION_COOKIE)?.value;
  return {
    theme: isTheme(theme) ? theme : DEFAULT_THEME,
    ambient: isAmbient(ambient) ? ambient : DEFAULT_AMBIENT,
    motion: isMotion(motion) ? motion : DEFAULT_MOTION,
    sidebar: (jar.get(SIDEBAR_COOKIE)?.value === "collapsed" ? "collapsed" : "expanded") as SidebarState,
    sidebarWidth: sidebarWidth(jar.get(SIDEBAR_WIDTH_COOKIE)?.value),
    glassTone: isGlassTone(jar.get(GLASS_TONE_COOKIE)?.value) ? (jar.get(GLASS_TONE_COOKIE)!.value as GlassTone) : DEFAULT_GLASS_TONE,
  };
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common");
  return {
    title: { default: t("productName"), template: `%s · ${t("productName")}` },
    description: t("tagline"),
    robots: { index: false, follow: false },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const { theme, ambient } = await appearance();
  if (theme !== "system") {
    const scheme = resolveScheme(theme, ambient);
    return { themeColor: themeColor(theme, ambient, scheme), colorScheme: scheme };
  }
  return {
    themeColor: [
      { media: "(prefers-color-scheme: light)", color: themeColor(theme, ambient, "light") },
      { media: "(prefers-color-scheme: dark)", color: themeColor(theme, ambient, "dark") },
    ],
    colorScheme: "dark light",
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  const initial = await appearance();
  // The response's script nonce (src/proxy.ts, src/lib/csp.ts): the only inline script of the page carries it.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const { theme, ambient, motion, sidebar, glassTone, sidebarWidth: width } = initial;
  return (
    // data-scheme is corrected before the first paint by SCHEME_SCRIPT when following the device.
    <html
      lang={locale}
      data-theme={theme}
      data-scheme={resolveScheme(theme, ambient)}
      data-ambient={ambient}
      data-motion={motion}
      data-sidebar={sidebar}
      data-glass-tone={glassTone}
      style={width ? ({ "--sidebar-expanded-w": `${width}px` } as React.CSSProperties) : undefined}
      className={`${GeistMono.variable} h-full`}
      suppressHydrationWarning
    >
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: SCHEME_SCRIPT }} />
        <style dangerouslySetInnerHTML={{ __html: paletteStyles() }} />
      </head>
      <body className="min-h-full font-sans">
        <BrowserConfig />
        <AmbientBackground />
        {/* Only what the client components need, per part of the app: each part's layout gives its own
            (src/i18n/client-namespaces.ts); here, the root's (notifications, the error page). */}
        <NextIntlClientProvider messages={await clientMessages("root")}>
          <AppearanceProvider initial={initial}>
            <TooltipProvider>
              <MotionProvider>{children}</MotionProvider>
            </TooltipProvider>
            <Toaster />
          </AppearanceProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
