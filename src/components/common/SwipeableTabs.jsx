import React from 'react';
import useSmoothSwipe from '../../hooks/useSmoothSwipe';

/**
 * Declarative wrapper for swipeable tab panels with GPU-accelerated
 * translate3d drag resistance and 260ms cubic-bezier(0.22, 1, 0.36, 1) transitions.
 */
export default function SwipeableTabs({
  tabs = [],
  activeTab,
  onTabChange,
  disabled = false,
  className = '',
  children,
}) {
  const { containerRef, swipeHandlers } = useSmoothSwipe({
    tabs,
    activeTab,
    onTabChange,
    disabled,
  });

  return (
    <div
      ref={containerRef}
      className={`min-w-0 will-change-transform ${className}`}
      {...swipeHandlers}
    >
      {children}
    </div>
  );
}
