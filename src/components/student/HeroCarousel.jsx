import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import useSwipeGesture from '../../hooks/useSwipeGesture';

const DEFAULT_BANNER_EN = {
  id: 'default-course-banner',
  badge_text: 'ALL EXAMS SYLLABUS',
  title: 'Target Your Exam With Structured Study Modules',
  subtitle: 'Chapter notes, high-yield practice questions, and timed mock tests designed for rankers.',
  cta_text: 'Explore Exams',
  cta_link: '/explore',
  show_text_overlay: true
};

const DEFAULT_BANNER_HI = {
  id: 'default-course-banner',
  badge_text: 'सभी परीक्षा पाठ्यक्रम',
  title: 'संरचित अध्ययन मॉड्यूल के साथ अपनी परीक्षा को लक्ष्य बनाएं',
  subtitle: 'टॉपर्स के लिए तैयार अध्याय नोट्स, उच्च-उपयोगी अभ्यास प्रश्न और टाइम्ड मॉक टेस्ट।',
  cta_text: 'परीक्षाएं देखें',
  cta_link: '/explore',
  show_text_overlay: true
};

const BANNER_CACHE_KEY = 'zyvra_cached_banners_v1';

function readCachedBanners() {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(BANNER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.items)) return null;
    const now = Date.now();
    return parsed.items.filter((b) => {
      if (b.start_date && new Date(b.start_date).getTime() > now) return false;
      if (b.end_date && new Date(b.end_date).getTime() < now) return false;
      return true;
    });
  } catch {
    return null;
  }
}

export default function HeroCarousel() {
  const { language } = useThemeLanguage();
  const isHindi = language === 'hi';
  const navigate = useNavigate();
  const [currentSlide, setCurrentSlide] = useState(0);
  const [banners, setBanners] = useState(() => readCachedBanners() || []);
  const [bannersLoaded, setBannersLoaded] = useState(() => !supabase || readCachedBanners() !== null);
  const [isPaused, setIsPaused] = useState(false);

  // Fetch Active Promotional Banners strictly from Supabase (stale-while-revalidate)
  const fetchBanners = useCallback(async () => {
    if (!supabase) {
      setBannersLoaded(true);
      return;
    }
    try {
      const { data, error } = await supabase
        .from('promotional_banners')
        .select('*')
        .eq('is_active', true)
        .order('display_order', { ascending: true })
        .order('created_at', { ascending: false });

      if (!error && data && data.length > 0) {
        const now = Date.now();
        const activeList = data.filter((b) => {
          if (b.start_date && new Date(b.start_date).getTime() > now) return false;
          if (b.end_date && new Date(b.end_date).getTime() < now) return false;
          return true;
        });
        setBanners(activeList);
        try {
          window.localStorage.setItem(BANNER_CACHE_KEY, JSON.stringify({ items: activeList, ts: Date.now() }));
        } catch { /* ignore storage quota */ }
      } else {
        setBanners([]);
      }
    } catch (err) {
      console.error('Failed to load promotional banners:', err);
    } finally {
      setBannersLoaded(true);
    }
  }, []);

  useEffect(() => {
    fetchBanners();
  }, [fetchBanners]);

  // Slides array: active banners from DB or fallback localized default banner
  const defaultBanner = isHindi ? DEFAULT_BANNER_HI : DEFAULT_BANNER_EN;
  const slides = banners.length > 0 ? banners : [defaultBanner];
  const totalSlides = slides.length;

  // Auto-advance timer (5 seconds)
  useEffect(() => {
    if (isPaused || totalSlides <= 1) return;

    const timer = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % totalSlides);
    }, 5000);

    return () => clearInterval(timer);
  }, [isPaused, totalSlides]);

  const { swipeHandlers: carouselSwipeHandlers } = useSwipeGesture({
    dragVisual: false,
    disabled: totalSlides <= 1,
    onSwipeLeft: () => setCurrentSlide((prev) => (prev + 1) % totalSlides),
    onSwipeRight: () => setCurrentSlide((prev) => (prev - 1 + totalSlides) % totalSlides)
  });

  // Full-Banner Click Redirect
  const handleBannerClick = (banner) => {
    const link = banner?.cta_link || '/explore';
    if (link.startsWith('http://') || link.startsWith('https://')) {
      window.open(link, '_blank', 'noopener,noreferrer');
    } else {
      navigate(link);
    }
  };

  const activeBanner = slides[currentSlide] || slides[0];
  const hasCustomImage = Boolean(activeBanner.custom_image_url);
  // Mode A (Text Overlay) vs Mode B (Pure Artwork + Button Only)
  const showTextOverlay = activeBanner.show_text_overlay !== false && activeBanner.banner_mode !== 'full_image';

  if (!bannersLoaded) {
    return (
      <div className="space-y-2" aria-hidden="true">
        <div className="w-full aspect-[2.1/1] sm:aspect-[2.6/1] md:aspect-[3.1/1] max-h-[260px] rounded-2xl dark:bg-slate-800/70 bg-slate-200/80 animate-pulse border dark:border-slate-800 border-slate-200" />
      </div>
    );
  }

  return (
    <div className="space-y-2">
    <div
      role="link"
      tabIndex={0}
      aria-label={activeBanner.title || 'Promotional Banner'}
      onClick={() => handleBannerClick(activeBanner)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleBannerClick(activeBanner);
        }
      }}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      {...carouselSwipeHandlers}
      onTouchStart={(e) => {
        setIsPaused(true);
        carouselSwipeHandlers.onTouchStart(e);
      }}
      onTouchEnd={(e) => {
        setIsPaused(false);
        carouselSwipeHandlers.onTouchEnd(e);
      }}
      className="hero-carousel-banner group relative overflow-hidden rounded-2xl w-full aspect-[2.1/1] sm:aspect-[2.6/1] md:aspect-[3.1/1] max-h-[260px] cursor-pointer select-none transition-colors duration-300 shadow-sm hover:shadow-lg dark:shadow-indigo-950/30 border dark:border-indigo-500/25 border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
    >
      {/* 1. FULL-BLEED BACKGROUND IMAGE (Seamless ambient fill for artwork banners, zero harsh dark bars & zero crop) */}
      {hasCustomImage ? (
        <div className="absolute inset-0 bg-[#0F172A] pointer-events-none flex items-center justify-center overflow-hidden">
          {!showTextOverlay && (
            <img
              src={activeBanner.custom_image_url}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover object-center scale-110 blur-2xl opacity-75 saturate-125 pointer-events-none"
            />
          )}
          <img
            src={activeBanner.custom_image_url}
            alt={activeBanner.alt_text || 'Promotional banner'}
            className={`relative z-10 w-full h-full object-center ${showTextOverlay ? 'object-cover' : 'object-contain'}`}
          />
        </div>
      ) : (
        /* Fallback Clean Geometric Tech Gradient (Light-mode friendly, Dark obsidian in dark mode) */
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-50 via-white to-sky-50 dark:from-[#1E293B] dark:via-[#0F172A] dark:to-[#0B1120] pointer-events-none">
          <div className="absolute inset-0 opacity-[0.06] dark:opacity-10 text-indigo-900 dark:text-white">
            <svg className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <pattern id="banner-tech-grid" width="28" height="28" patternUnits="userSpaceOnUse">
                  <path d="M 28 0 L 0 0 0 28" fill="none" stroke="currentColor" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#banner-tech-grid)" />
            </svg>
          </div>
          <div className="absolute -top-16 -right-16 w-56 h-56 rounded-full bg-indigo-500/15 dark:bg-indigo-500/20 blur-3xl" />
        </div>
      )}

      {/* 2. MODE A: BACKGROUND + TEXT + BUTTON OVERLAY */}
      {showTextOverlay ? (
        <>
          {/* Dark gradient scrim only when overlaid on top of a custom photo */}
          {hasCustomImage && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background: `linear-gradient(90deg, rgba(2,6,23,${Math.max(0.2, Math.min(0.95, Number(activeBanner.overlay_opacity ?? 75) / 100))}) 0%, rgba(2,6,23,${Math.max(0.1, Math.min(0.85, (Number(activeBanner.overlay_opacity ?? 75) / 100) * 0.7))}) 55%, rgba(2,6,23,0.18) 100%)`
              }}
            />
          )}

          {/* Text and Action Content (No right icon box!) */}
          <div className="relative z-10 w-full h-full p-4 pb-6 sm:p-6 md:p-8 flex flex-col justify-between max-w-xl md:max-w-2xl">
            <div className="space-y-1 sm:space-y-2">
              {activeBanner.badge_text && (
                <span className={`inline-flex items-center text-[11px] sm:text-xs font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border shadow-xs ${
                  hasCustomImage
                    ? 'bg-amber-400/20 text-amber-300 border-amber-400/40'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30 dark:border-amber-400/40'
                }`}>
                  {activeBanner.badge_text}
                </span>
              )}

              <h2
                className={`text-base sm:text-xl md:text-2xl font-black tracking-tight leading-snug line-clamp-2 ${
                  hasCustomImage
                    ? '!text-white drop-shadow-md'
                    : 'text-slate-900 dark:text-white'
                }`}
                style={activeBanner.text_color ? { color: activeBanner.text_color } : undefined}
              >
                {activeBanner.title}
              </h2>

              {activeBanner.subtitle && (
                <p
                  className={`text-xs sm:text-sm line-clamp-2 font-medium max-w-lg ${
                    hasCustomImage
                      ? '!text-slate-100 drop-shadow-sm'
                      : 'text-slate-600 dark:text-slate-200'
                  }`}
                  style={activeBanner.text_color ? { color: activeBanner.text_color, opacity: 0.92 } : undefined}
                >
                  {activeBanner.subtitle}
                </p>
              )}
            </div>

            {/* CTA Action Pill */}
            <div className="pt-2">
              <span className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-indigo-600 group-hover:bg-indigo-500 text-white font-bold text-xs sm:text-sm transition-colors shadow-sm">
                <span>
                  {(() => {
                    const raw = String(activeBanner.cta_text || '').trim();
                    if (!raw) return isHindi ? 'अभी देखें' : 'Explore Now';
                    // Keep fallback CTA aligned with active UI language if DB banner uses generic English/Hindi label
                    const hasHindi = /[\u0900-\u097F]/.test(raw);
                    const hasLatin = /[A-Za-z]/.test(raw);
                    if (isHindi && hasLatin && !hasHindi && raw.toLowerCase() === 'explore exams') return 'परीक्षाएं देखें';
                    if (!isHindi && hasHindi && !hasLatin) return 'Explore Now';
                    return raw;
                  })()}
                </span>
                <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
              </span>
            </div>
          </div>
        </>
      ) : null}

      {/* Desktop Prev / Next Navigation Arrows */}
      {totalSlides > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous Banner"
            onClick={(e) => {
              e.stopPropagation();
              setCurrentSlide((prev) => (prev - 1 + totalSlides) % totalSlides);
            }}
            className="hidden sm:flex absolute left-2.5 top-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-black/50 hover:bg-black/75 text-white items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-20 backdrop-blur-xs border border-white/20"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            aria-label="Next Banner"
            onClick={(e) => {
              e.stopPropagation();
              setCurrentSlide((prev) => (prev + 1) % totalSlides);
            }}
            className="hidden sm:flex absolute right-2.5 top-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-black/50 hover:bg-black/75 text-white items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-20 backdrop-blur-xs border border-white/20"
          >
            <ChevronRight size={18} />
          </button>
        </>
      )}
    </div>

    {/* Pagination Dots Placed Cleanly Below Banner Image (Zero Artwork Overlap) */}
    {totalSlides > 1 && (
      <div
        role="presentation"
        className="flex items-center justify-center gap-1.5"
      >
        {slides.map((_, idx) => (
          <button
            key={idx}
            type="button"
            aria-label={`Go to slide ${idx + 1}`}
            onClick={() => setCurrentSlide(idx)}
            className={`transition-all duration-300 rounded-full h-1.5 ${
              currentSlide === idx
                ? 'w-6 bg-indigo-500 dark:bg-indigo-400'
                : 'w-2 bg-slate-300 dark:bg-slate-700 hover:bg-slate-400 dark:hover:bg-slate-500'
            }`}
          />
        ))}
      </div>
    )}
    </div>
  );
}
