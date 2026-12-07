export const SPLASH_DARK_BG = '#090d16';
export const SPLASH_LIGHT_BG = '#f8fafc';

/**
 * Resolve whether the startup splash should render in dark mode.
 * Priority:
 * 1. Explicit app theme ('dark' | 'light')
 * 2. Resolved theme from ThemeLanguageContext ('dark' | 'light')
 * 3. System media query (prefers-color-scheme: dark)
 * 4. DOM root class fallback
 */
export function resolveSplashIsDark({
  appTheme,
  resolvedTheme,
  prefersDark,
  domIsDark
} = {}) {
  if (appTheme === 'dark') return true;
  if (appTheme === 'light') return false;
  if (resolvedTheme === 'dark') return true;
  if (resolvedTheme === 'light') return false;
  if (typeof prefersDark === 'boolean') return prefersDark;
  if (typeof domIsDark === 'boolean') return domIsDark;
  return false;
}

export function getSplashThemePalette(isDark) {
  return isDark
    ? {
        mode: 'dark',
        background: SPLASH_DARK_BG,
        text: '#f8fafc',
        mutedText: '#94a3b8',
        badgeBg: 'rgba(15, 23, 42, 0.75)',
        badgeBorder: 'rgba(148, 163, 184, 0.24)'
      }
    : {
        mode: 'light',
        background: SPLASH_LIGHT_BG,
        text: '#0f172a',
        mutedText: '#475569',
        badgeBg: 'rgba(255, 255, 255, 0.88)',
        badgeBorder: 'rgba(15, 23, 42, 0.12)'
      };
}
