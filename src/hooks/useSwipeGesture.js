import { useCallback, useRef } from 'react';

function hasScrollableHorizontalAncestor(target, boundary) {
  let node = target;
  while (node && node !== boundary && node !== document.body) {
    if (node.nodeType === 1) {
      if (
        node.matches?.('.no-scrollbar, input, textarea, select, [data-no-swipe="true"]')
      ) {
        return true;
      }
      if (node.classList?.contains('matching-table-card') && node.scrollWidth > node.clientWidth + 4) {
        return true;
      }
      if (node.scrollWidth > node.clientWidth + 8) {
        const style = window.getComputedStyle?.(node);
        const ox = style?.overflowX;
        if (ox === 'auto' || ox === 'scroll') return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Lightweight, zero-rerender horizontal swipe hook.
 * Mutates targetRef.current.style.transform directly via rAF during drag
 * so large components never re-render per frame.
 */
export default function useSwipeGesture({
  targetRef = null,
  onSwipeLeft,
  onSwipeRight,
  canSwipeLeft = true,
  canSwipeRight = true,
  enablePointer = false,
  dragVisual = true,
  autoAnimateOnSwipe = true,
  ignoreSelector = '',
  maxDrag = 160,
  minDistance = 44,
  ignoreButtons = false,
  disabled = false
} = {}) {
  const gestureRef = useRef(null);
  const rafRef = useRef(0);
  const activeAnimRef = useRef(null);
  const suppressClickUntilRef = useRef(0);

  const applyTransform = useCallback((x, immediate = false) => {
    const el = targetRef?.current;
    if (!el || !dragVisual) return;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const write = () => {
      if (!targetRef?.current) return;
      if (immediate && activeAnimRef.current) {
        activeAnimRef.current.cancel();
        activeAnimRef.current = null;
      }
      targetRef.current.style.transition = (immediate || reduced)
        ? 'none'
        : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms cubic-bezier(0.22, 1, 0.36, 1)';
      targetRef.current.style.transform = x === 0 ? '' : `translate3d(${x}px, 0, 0)`;
      if (x === 0) {
        targetRef.current.style.opacity = '';
      } else {
        targetRef.current.style.opacity = String(Math.max(0.76, 1 - Math.abs(x) / 520));
      }
    };
    if (immediate) {
      // Apply synchronously on touchmove for 1:1 finger tracking with zero frame lag
      write();
      return;
    }
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      write();
    });
  }, [targetRef, dragVisual]);

  const animateSlideIn = useCallback((direction) => {
    const el = targetRef?.current;
    if (!el || !dragVisual) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      applyTransform(0, true);
      return;
    }
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    el.style.transition = 'none';
    el.style.transform = '';
    el.style.opacity = '';
    const startX = direction === 'left' ? 24 : -24;
    if (typeof el.animate === 'function') {
      if (activeAnimRef.current) activeAnimRef.current.cancel();
      activeAnimRef.current = el.animate(
        [
          { transform: `translate3d(${startX}px, 0, 0)`, opacity: 0.6 },
          { transform: 'translate3d(0, 0, 0)', opacity: 1 }
        ],
        { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
      activeAnimRef.current.onfinish = () => { activeAnimRef.current = null; };
      activeAnimRef.current.oncancel = () => { activeAnimRef.current = null; };
      return;
    }
    el.style.transform = `translate3d(${startX}px, 0, 0)`;
    el.style.opacity = '0.6';
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = requestAnimationFrame(() => {
        if (!targetRef?.current) return;
        targetRef.current.style.transition =
          'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms cubic-bezier(0.22, 1, 0.36, 1)';
        targetRef.current.style.transform = '';
        targetRef.current.style.opacity = '';
      });
    });
  }, [targetRef, dragVisual, applyTransform]);

  const resetGesture = useCallback(() => {
    gestureRef.current = null;
    applyTransform(0, false);
  }, [applyTransform]);

  const startGesture = useCallback((x, y, pointer, target, currentTarget) => {
    if (disabled) return;
    if (ignoreButtons && target?.closest?.('button, a')) return;
    if (ignoreSelector && target?.closest?.(ignoreSelector)) return;
    if (hasScrollableHorizontalAncestor(target, currentTarget)) {
      gestureRef.current = null;
      return;
    }
    gestureRef.current = { x, y, t: Date.now(), pointer, swiping: false, lockedVertical: false, lastDx: 0 };
  }, [disabled, ignoreButtons, ignoreSelector]);

  const moveGesture = useCallback((x, y) => {
    const g = gestureRef.current;
    if (!g || g.lockedVertical) return;
    const dx = x - g.x;
    const dy = y - g.y;
    if (!g.swiping) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        g.lockedVertical = true;
        return;
      }
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        g.swiping = true;
        window.getSelection?.()?.removeAllRanges?.();
      } else {
        return;
      }
    }
    const atEdge = (dx < 0 && !canSwipeLeft) || (dx > 0 && !canSwipeRight);
    const clamped = atEdge
      ? Math.sign(dx) * Math.min(48, Math.abs(dx) * 0.22)
      : Math.max(-maxDrag, Math.min(maxDrag, dx));
    g.lastDx = clamped;
    applyTransform(clamped, true);
  }, [canSwipeLeft, canSwipeRight, maxDrag, applyTransform]);

  const endGesture = useCallback((x, y) => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g || g.lockedVertical) return;
    const dx = x - g.x;
    const dy = y - g.y;
    const dt = Math.max(1, Date.now() - g.t);
    const velocity = Math.abs(dx) / dt;
    const isClearHorizontal =
      (Math.abs(dx) >= minDistance && Math.abs(dx) > Math.abs(dy) * 1.15) ||
      (Math.abs(dx) >= 24 && dt < 220 && velocity >= 0.35 && Math.abs(dx) > Math.abs(dy) * 1.25);

    if (g.swiping || isClearHorizontal) {
      suppressClickUntilRef.current = Date.now() + 360;
      window.getSelection?.()?.removeAllRanges?.();
    }

    if (isClearHorizontal) {
      if (dx < 0 && canSwipeLeft && typeof onSwipeLeft === 'function') {
        onSwipeLeft(g.lastDx || dx);
        if (autoAnimateOnSwipe) animateSlideIn('left');
        return;
      }
      if (dx > 0 && canSwipeRight && typeof onSwipeRight === 'function') {
        onSwipeRight(g.lastDx || dx);
        if (autoAnimateOnSwipe) animateSlideIn('right');
        return;
      }
    }
    applyTransform(0, false);
  }, [minDistance, canSwipeLeft, canSwipeRight, onSwipeLeft, onSwipeRight, autoAnimateOnSwipe, applyTransform, animateSlideIn]);

  const swipeHandlers = {
    style: { touchAction: 'pan-y' },
    onClickCapture: (e) => {
      if (Date.now() < suppressClickUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onTouchStart: (e) => {
      if (e.touches?.length !== 1) return;
      startGesture(e.touches[0].clientX, e.touches[0].clientY, false, e.target, e.currentTarget);
    },
    onTouchMove: (e) => {
      if (!gestureRef.current || gestureRef.current.pointer || e.touches?.length !== 1) return;
      moveGesture(e.touches[0].clientX, e.touches[0].clientY);
    },
    onTouchCancel: () => {
      if (gestureRef.current && !gestureRef.current.pointer) resetGesture();
    },
    onTouchEnd: (e) => {
      if (!gestureRef.current || gestureRef.current.pointer || !e.changedTouches?.length) return;
      endGesture(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
    },
    ...(enablePointer
      ? {
          onPointerDown: (e) => {
            if (e.pointerType === 'touch') return;
            startGesture(e.clientX, e.clientY, true, e.target, e.currentTarget);
          },
          onPointerMove: (e) => {
            if (!gestureRef.current?.pointer) return;
            moveGesture(e.clientX, e.clientY);
          },
          onPointerCancel: () => {
            if (gestureRef.current?.pointer) resetGesture();
          },
          onPointerUp: (e) => {
            if (!gestureRef.current?.pointer) return;
            endGesture(e.clientX, e.clientY);
          }
        }
      : {})
  };

  return { swipeHandlers, suppressClickUntilRef };
}
