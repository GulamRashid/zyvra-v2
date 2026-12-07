import { useEffect, useRef, useState } from 'react';

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event) => setReduced(event.matches);
    mql.addEventListener?.('change', handleChange);
    return () => mql.removeEventListener?.('change', handleChange);
  }, []);

  return reduced;
}

/**
 * Reusable wrapper for @animateicons/react/lucide icons:
 * - Defaults to color="currentColor" so Tailwind dark/light classes control color
 * - Respects prefers-reduced-motion
 * - Triggers animation on hover, focus, or mobile pointerDown (and via parent `active` prop)
 */
export default function AnimatedLucideIcon({
  icon: IconComponent,
  size = 18,
  color = 'currentColor',
  className = '',
  active = false,
  ...rest
}) {
  const iconRef = useRef(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    if (reducedMotion || !iconRef.current) return;
    if (active) {
      iconRef.current.startAnimation?.();
    } else {
      iconRef.current.stopAnimation?.();
    }
  }, [active, reducedMotion]);

  if (!IconComponent) return null;

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 ${className}`}
      onPointerDown={() => {
        if (!reducedMotion) iconRef.current?.startAnimation?.();
      }}
      onMouseEnter={() => {
        if (!reducedMotion) iconRef.current?.startAnimation?.();
      }}
      onMouseLeave={() => {
        iconRef.current?.stopAnimation?.();
      }}
    >
      <IconComponent
        ref={iconRef}
        size={size}
        color={color}
        isAnimated={!reducedMotion}
        {...rest}
      />
    </span>
  );
}
