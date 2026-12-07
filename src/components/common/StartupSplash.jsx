import { useEffect, useRef, useState } from 'react';
import lottie from 'lottie-web';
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
    const container = containerRef.current;
    if (!container || !boyStudyingData?.layers?.length || typeof lottie?.loadAnimation !== 'function') {
      setLottieFailed(true);
      return undefined;
    }

    container.innerHTML = '';
    let animInstance = null;

    try {
      animInstance = lottie.loadAnimation({
        container,
        renderer: 'svg',
        loop: true,
        autoplay: true,
        animationData: boyStudyingData,
        rendererSettings: {
          preserveAspectRatio: 'xMidYMid meet'
        }
      });
      animInstance.addEventListener?.('data_failed', () => {
        setLottieFailed(true);
      });
    } catch {
      setLottieFailed(true);
    }

    return () => {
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
    ? 'लोड हो रहा है…'
    : 'Loading…');

  return (
    <main
      className="zyvra-startup-splash min-h-screen min-h-[100svh] w-full flex items-center justify-center px-4 py-6 select-none overflow-hidden"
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
      <span className="sr-only">{loadingLabel}</span>
      <div
        className="zyvra-startup-stage w-full max-w-[440px] sm:max-w-[540px]"
        style={{ width: '100%', maxWidth: 'min(540px, 100%)', aspectRatio: '1400 / 980' }}
      >
        {lottieFailed ? (
          <div
            className="w-full h-full flex items-center justify-center"
            style={{ color: palette.mutedText }}
          >
            <div className="w-10 h-10 rounded-full border-2 border-current border-t-transparent animate-spin" aria-hidden="true" />
          </div>
        ) : (
          <div
            ref={containerRef}
            className="zyvra-startup-lottie w-full h-full block pointer-events-none"
            style={{ width: '100%', height: '100%' }}
            aria-hidden="true"
          />
        )}
      </div>
    </main>
  );
}
