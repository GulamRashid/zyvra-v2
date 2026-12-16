import React, { useEffect, useRef, useState } from 'react';

/**
 * Lightweight, lazy-loaded Lottie micro-animation icon.
 * - Dynamically imports `lottie-web` so it never bloats the initial bundle.
 * - Respects `prefers-reduced-motion: reduce` by rendering the static `fallback`.
 * - Pauses playback automatically when off-screen via `IntersectionObserver`.
 */
export function AnimatedLottieIcon({
  animationData,
  size = 20,
  className = '',
  loop = true,
  autoplay = true,
  fallback = null,
  ariaLabel,
}) {
  const containerRef = useRef(null);
  const animRef = useRef(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (prefersReducedMotion || !animationData || !containerRef.current) {
      return undefined;
    }

    let cancelled = false;
    let observer = null;
    let animInstance = null;

    const init = async () => {
      try {
        const mod = await import('lottie-web');
        if (cancelled || !containerRef.current) return;
        const lottie = mod.default || mod;

        animInstance = lottie.loadAnimation({
          container: containerRef.current,
          renderer: 'svg',
          loop,
          autoplay,
          animationData,
          rendererSettings: {
            preserveAspectRatio: 'xMidYMid meet',
          },
        });

        animRef.current = animInstance;
        setIsLoaded(true);

        if (typeof globalThis.IntersectionObserver !== 'undefined') {
          observer = new globalThis.IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (!entry || !animRef.current) return;
              if (entry.isIntersecting) {
                if (autoplay) animRef.current.play();
              } else {
                animRef.current.pause();
              }
            },
            { threshold: 0.05 }
          );
          observer.observe(containerRef.current);
        }
      } catch {
        // Silently keep fallback icon if lottie-web fails to load
      }
    };

    void init();

    return () => {
      cancelled = true;
      if (observer) observer.disconnect();
      if (animInstance) {
        animInstance.destroy();
      }
      animRef.current = null;
      setIsLoaded(false);
    };
  }, [animationData, loop, autoplay, prefersReducedMotion]);

  if (prefersReducedMotion) {
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 ${className}`}
        style={{ width: size, height: size }}
        aria-label={ariaLabel}
        aria-hidden={!ariaLabel}
      >
        {fallback}
      </span>
    );
  }

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      style={{ width: size, height: size }}
      aria-label={ariaLabel}
      aria-hidden={!ariaLabel}
    >
      {!isLoaded && fallback ? (
        <span className="inline-flex items-center justify-center">{fallback}</span>
      ) : null}
      <span
        ref={containerRef}
        className={`inline-block w-full h-full ${!isLoaded && fallback ? 'sr-only' : ''}`}
      />
    </span>
  );
}

export default AnimatedLottieIcon;
