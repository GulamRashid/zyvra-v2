import { useRef } from 'react';
import useSwipeGesture from './useSwipeGesture';

/**
 * Reusable smooth horizontal swipe hook for tabbed views.
 * Tracks onTouchMove with translate3d drag resistance + vertical scroll angle lock,
 * and animates smoothly (260ms cubic-bezier(0.22, 1, 0.36, 1)) into the next/previous tab.
 */
export default function useSmoothSwipe({
  tabs = [],
  activeTab,
  onTabChange,
  disabled = false,
  minDistance = 44,
  maxDrag = 140,
  enablePointer = false,
  ignoreButtons = true,
  ignoreSelector = '[data-no-tab-swipe="true"]',
}) {
  const containerRef = useRef(null);
  const activeIndex = tabs.indexOf(activeTab);
  const canSwipeLeft = !disabled && activeIndex >= 0 && activeIndex < tabs.length - 1;
  const canSwipeRight = !disabled && activeIndex > 0;

  const { swipeHandlers } = useSwipeGesture({
    targetRef: containerRef,
    dragVisual: true,
    disabled: disabled || activeIndex < 0,
    minDistance,
    maxDrag,
    enablePointer,
    ignoreButtons,
    ignoreSelector,
    canSwipeLeft,
    canSwipeRight,
    onSwipeLeft: () => {
      if (canSwipeLeft && typeof onTabChange === 'function') {
        onTabChange(tabs[activeIndex + 1]);
      }
    },
    onSwipeRight: () => {
      if (canSwipeRight && typeof onTabChange === 'function') {
        onTabChange(tabs[activeIndex - 1]);
      }
    },
  });

  return {
    containerRef,
    swipeHandlers,
    activeIndex,
    canSwipeLeft,
    canSwipeRight,
  };
}
