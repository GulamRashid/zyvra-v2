import { useEffect, useState } from 'react';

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
 * Lightweight GPU-accelerated wrapper around Lucide icons with reduced-motion support.
 */
export default function AnimatedLucideIcon({
  icon: IconComponent,
  size = 18,
  color = 'currentColor',
  className = '',
  active = false,
  ...rest
}) {
  const reducedMotion = usePrefersReducedMotion();

  if (!IconComponent) return null;

  const motionClass = reducedMotion
    ? ''
    : `transition-transform duration-200 ${active ? 'scale-110' : 'hover:scale-110 active:scale-95'}`;

  return (
    <span className={`inline-flex items-center justify-center shrink-0 ${motionClass} ${className}`}>
      <IconComponent size={size} color={color} {...rest} />
    </span>
  );
}
