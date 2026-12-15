import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { STORAGE_KEYS, readStorage, writeStorage } from '../lib/storage';
import type { RestaurantTheme } from '../lib/types';

type ThemeMode = 'light' | 'dark';

interface ThemeContextValue {
  mode: ThemeMode;
  isDark: boolean;
  toggle: () => void;
  setMode: (mode: ThemeMode) => void;
  setRestaurantTheme: (theme: RestaurantTheme | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

function normalizeThemeMode(value: string | null): ThemeMode | null {
  if (value === 'light' || value === 'dark') return value;
  return null;
}

function getInitialMode(): ThemeMode {
  const stored = normalizeThemeMode(readStorage(STORAGE_KEYS.theme));
  if (stored) return stored;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function applyRestaurantTheme(theme: RestaurantTheme | null): void {
  const root = document.documentElement;
  const primary = theme?.primaryColor && isHexColor(theme.primaryColor) ? theme.primaryColor : null;
  const accent = theme?.accentColor && isHexColor(theme.accentColor) ? theme.accentColor : null;

  if (primary) {
    root.style.setProperty('--accent', primary);
    root.style.setProperty('--focus', primary);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--focus');
  }

  if (accent) {
    root.style.setProperty('--accent-strong', accent);
  } else {
    root.style.removeProperty('--accent-strong');
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => getInitialMode());
  const [restaurantTheme, setRestaurantThemeState] = useState<RestaurantTheme | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    writeStorage(STORAGE_KEYS.theme, mode);
  }, [mode]);

  useEffect(() => {
    applyRestaurantTheme(restaurantTheme);
  }, [restaurantTheme, mode]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      isDark: mode === 'dark',
      toggle: () => setModeState((current) => (current === 'dark' ? 'light' : 'dark')),
      setMode: (next) => setModeState(next),
      setRestaurantTheme: (theme) => setRestaurantThemeState(theme),
    }),
    [mode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
