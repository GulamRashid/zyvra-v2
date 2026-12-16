import { useEffect, useRef } from 'react';

/**
 * Reusable, GPU-friendly Lottie Animation Player
 * Dynamically loads lottie-web so heavy animation runtime never bloats initial boot.
 */
export default function LottiePlayer({
  animationData,
  path,
  loop = true,
  autoplay = true,
  className = 'w-24 h-24',
  style = {}
}) {
  const containerRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current) return undefined;
    if (!animationData && !path) return undefined;

    let cancelled = false;
    let animInstance = null;

    import('lottie-web')
      .then((mod) => {
        if (cancelled || !containerRef.current) return;
        const lottie = mod?.default || mod;
        if (typeof lottie?.loadAnimation !== 'function') return;
        animInstance = lottie.loadAnimation({
          container: containerRef.current,
          renderer: 'svg',
          loop,
          autoplay,
          ...(animationData ? { animationData } : { path })
        });
      })
      .catch((err) => {
        console.warn('Lottie animation failed to load:', err);
      });

    return () => {
      cancelled = true;
      if (animInstance) {
        try {
          animInstance.destroy();
        } catch {
          /* lottie instance already destroyed */
        }
      }
    };
  }, [animationData, path, loop, autoplay]);

  return (
    <div
      ref={containerRef}
      className={`inline-block pointer-events-none ${className}`}
      style={style}
      aria-hidden="true"
    />
  );
}
