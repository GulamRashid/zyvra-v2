import { useEffect, useRef, useState } from 'react';
import boyStudyingData from '../../assets/lottie/boy-studying.json';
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
  const containerRef = useRef(null);
  const [lottieFailed, setLottieFailed] = useState(false);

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

  useEffect(() => {
    let active = true;
    let animInstance = null;

    if (!containerRef.current || !boyStudyingData?.layers?.length) {
      setLottieFailed(true);
      return undefined;
    }

    import('lottie-web')
      .then((mod) => {
        if (!active || !containerRef.current) return;
        const lottie = mod.default || mod;
        if (!lottie || typeof lottie.loadAnimation !== 'function') {
          setLottieFailed(true);
          return;
        }
        animInstance = lottie.loadAnimation({
          container: containerRef.current,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          animationData: boyStudyingData,
          rendererSettings: {
            preserveAspectRatio: 'xMidYMid meet'
          }
        });
        animInstance.addEventListener?.('data_failed', () => {
          if (active) setLottieFailed(true);
        });
      })
      .catch(() => {
        if (active) setLottieFailed(true);
      });

    return () => {
      active = false;
      if (animInstance) {
        try {
          animInstance.destroy();
        } catch {
          /* already destroyed */
        }
      }
    };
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
  const loadingLabel = message || (language === 'hi'
    ? 'आपका अध्ययन स्थान तैयार हो रहा है…'
    : 'Preparing your study space…');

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
      <div
        className="zyvra-startup-stage w-full max-w-[440px] sm:max-w-[520px] flex items-center justify-center"
        style={{ maxWidth: '100%', aspectRatio: '1400 / 980' }}
      >
        {lottieFailed ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3">
            <img
              src="/logo-192.png"
              alt="ZYVRA"
              className="w-20 h-20 rounded-2xl shadow-lg animate-pulse"
            />
            <span
              className="text-sm font-extrabold tracking-[0.22em] uppercase"
              style={{ color: palette.text }}
            >
              ZYVRA
            </span>
          </div>
        ) : (
          <div
            ref={containerRef}
            className="w-full h-full pointer-events-none"
            aria-hidden="true"
          />
        )}
      </div>

      <div className="mt-3 flex flex-col items-center gap-1.5 text-center">
        <div
          className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold tracking-[0.16em] uppercase border"
          style={{
            backgroundColor: palette.badgeBg,
            borderColor: palette.badgeBorder,
            color: palette.text
          }}
        >
          <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" aria-hidden="true" />
          <span>ZYVRA</span>
        </div>
        <p className="text-xs sm:text-sm font-medium" style={{ color: palette.mutedText }}>
          {loadingLabel}
        </p>
      </div>
    </main>
  );
}
