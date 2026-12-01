"use client";

import * as React from "react";
import { usePerformanceGuard } from "./performance-guard";
import {
  AMBIENT_COOKIE,
  APPEARANCE_COOKIE_MAX_AGE,
  GLASS_TONE_COOKIE,
  MOTION_COOKIE,
  SIDEBAR_COOKIE,
  THEME_COOKIE,
  type GlassTone,
  resolveScheme,
  type Ambient,
  type Motion,
  type SidebarState,
  type Theme,
} from "@/lib/theme";

/** Kept for the next visits (the root layout reads it before the first paint), without asking the server to redraw. */
function keep(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${APPEARANCE_COOKIE_MAX_AGE}; samesite=lax`;
}

type Appearance = { theme: Theme; ambient: Ambient; motion: Motion; sidebar: SidebarState; glassTone: GlassTone };

type AppearanceContextValue = Appearance & {
  setTheme: (theme: Theme) => void;
  setAmbient: (ambient: Ambient) => void;
  setMotion: (motion: Motion) => void;
  setSidebar: (sidebar: SidebarState) => void;
  setGlassTone: (tone: GlassTone) => void;
};

const AppearanceContext = React.createContext<AppearanceContextValue | null>(null);

/**
 * The device's appearance choices. A change shows at once (attributes on <html>, read by the CSS),
 * and is kept in cookies for the next visits (the root layout applies them before the first paint). The
 * cookies are written here: a server action that saved them redrew the whole app and emptied the router's
 * cache after each change (PERFORMANCE_BASELINE §4 item 8, §7.18).
 */
export function AppearanceProvider({ initial, children }: { initial: Appearance; children: React.ReactNode }) {
  const [state, setState] = React.useState(initial);
  usePerformanceGuard();

  const value = React.useMemo<AppearanceContextValue>(() => {
    const root = () => document.documentElement;
    return {
      ...state,
      setTheme(theme) {
        root().dataset.theme = theme;
        root().dataset.scheme = resolveScheme(theme, state.ambient, matchMedia("(prefers-color-scheme: light)").matches);
        setState((s) => ({ ...s, theme }));
        keep(THEME_COOKIE, theme);
      },
      setAmbient(ambient) {
        root().dataset.ambient = ambient;
        root().dataset.scheme = resolveScheme(state.theme, ambient, matchMedia("(prefers-color-scheme: light)").matches);
        setState((s) => ({ ...s, ambient }));
        keep(AMBIENT_COOKIE, ambient);
      },
      setMotion(motion) {
        root().dataset.motion = motion;
        setState((s) => ({ ...s, motion }));
        keep(MOTION_COOKIE, motion);
      },
      setSidebar(sidebar) {
        // A layout preference only: kept in a cookie without asking the server to redraw the page. The menu
        // shows it with its own attribute (`data-rail`, components/shell/use-sidebar-fold.ts), not one on <html>.
        keep(SIDEBAR_COOKIE, sidebar);
        setState((s) => ({ ...s, sidebar }));
      },
      setGlassTone(glassTone) {
        // Shown at once (CSS), kept in a cookie for the next visits without redrawing the page.
        root().dataset.glassTone = glassTone;
        keep(GLASS_TONE_COOKIE, glassTone);
        setState((s) => ({ ...s, glassTone }));
      },
    };
  }, [state]);

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): AppearanceContextValue {
  const value = React.useContext(AppearanceContext);
  if (!value) throw new Error("useAppearance outside AppearanceProvider");
  return value;
}
