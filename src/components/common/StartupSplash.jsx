import { useEffect, useState } from 'react';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { getSplashThemePalette, resolveSplashIsDark } from '../../lib/splashTheme';

function readSystemPrefersDark() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readStoredAppTheme() {
  if (typeof window === 'undefined') return undefined;
  try {
    return window.localStorage?.getItem('zyvra-theme') || undefined;
  } catch {
    return undefined;
  }
}

export default function StartupSplash({ message }) {
  const themeCtx = useThemeLanguage();
  const [prefersDark, setPrefersDark] = useState(readSystemPrefersDark);
  const [domIsDark, setDomIsDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMediaChange = (event) => setPrefersDark(event.matches);
    setPrefersDark(media.matches);
    media.addEventListener?.('change', onMediaChange);
    return () => media.removeEventListener?.('change', onMediaChange);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined' || typeof window.MutationObserver !== 'function') {
      return undefined;
    }
    const root = document.documentElement;
    const syncFromDom = () => setDomIsDark(root.classList.contains('dark'));
    syncFromDom();
    const observer = new window.MutationObserver(syncFromDom);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const appTheme = themeCtx?.theme ?? readStoredAppTheme();
  const isDark = resolveSplashIsDark({
    appTheme,
    resolvedTheme: themeCtx?.resolvedTheme,
    prefersDark,
    domIsDark
  });
  const palette = getSplashThemePalette(isDark);
  const language = themeCtx?.language || 'en';
  const loadingLabel = message || (language === 'hi' ? 'लोड हो रहा है…' : 'Loading…');

  return (
    <main
      className="zyvra-startup-splash min-h-screen min-h-[100svh] w-full flex flex-col items-center justify-center px-4 py-6 select-none overflow-hidden"
      style={{
        backgroundColor: palette.background,
        color: palette.text,
        transition: 'background-color 200ms ease, color 200ms ease'
      }}
      data-theme-mode={palette.mode}
      role="status"
      aria-live="polite"
      aria-label={loadingLabel}
    >
      <div className="flex flex-col items-center gap-4">
        <div className="relative w-16 h-16 flex items-center justify-center">
          <div
            className="absolute inset-0 rounded-2xl animate-pulse opacity-25"
            style={{ background: 'linear-gradient(135deg, #6366f1 0%, #f59e0b 100%)' }}
            aria-hidden="true"
          />
          <div className="relative w-14 h-14 rounded-2xl bg-indigo-600/15 border border-indigo-500/30 flex items-center justify-center shadow-lg">
            <img
              src="/logo-192.png"
              alt="ZYVRA"
              width={36}
              height={36}
              className="w-9 h-9 object-contain"
            />
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs font-bold tracking-wide" style={{ color: palette.mutedText }}>
          <span className="w-3.5 h-3.5 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin" aria-hidden="true" />
          <span>{loadingLabel}</span>
        </div>
      </div>
    </main>
  );
}
