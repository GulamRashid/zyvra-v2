import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BellRing, ChartNoAxesColumn, ChevronRight, ClipboardList,
  Compass, Home, Menu, Settings, Wrench, X,
  Shield, LogOut, Flame, Bookmark, GraduationCap, Zap
} from 'lucide-react';
import AnimatedLucideIcon from '../common/AnimatedLucideIcon';
import { useAuth } from '../../context/AuthContext';
import { useStudentStats } from '../../context/StudentStatsContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import BrandLogo from '../common/BrandLogo';
import AnimatedLottieIcon from '../common/AnimatedLottieIcon';
import fireAnimationData from '../../assets/lottie/fire.json';
import LanguageToggle from '../common/LanguageToggle';
import ThemeToggle from '../common/ThemeToggle';
import StudentBottomNav from '../navigation/StudentBottomNav';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import useModalBack from '../../hooks/useModalBack';

const DailyStreakModal = lazyWithRetry(() => import('../student/DailyStreakModal'));
import useSwipeGesture from '../../hooks/useSwipeGesture';
import { recoverOfflineSubmittedBackups } from '../../lib/examResilience';

const sections = [
  { to: '/', label: 'Home', key: 'home', Icon: Home },
  { to: '/explore', label: 'Explore Exams', key: 'explore', Icon: Compass },
  { to: '/purchases', label: 'My Exams', key: 'purchases', Icon: GraduationCap },
  { to: '/tests', label: 'Practice & Tests', key: 'tests', Icon: ClipboardList },
  { to: '/bookmarks', label: 'Saved Bookmarks', key: 'bookmarks', Icon: Bookmark },
  { to: '/analytics', label: 'Performance & Analytics', key: 'analytics', Icon: ChartNoAxesColumn },
  { to: '/toolbox', label: 'Study Toolbox', key: 'toolbox', Icon: Wrench },
  { to: '/profile', label: 'Profile & Settings', key: 'profile', Icon: Settings }
];

export default function StudentLayout() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 760px)').matches
      : false
  ));
  const [streakModalOpen, setStreakModalOpen] = useState(false);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [recoveredAttemptToast, setRecoveredAttemptToast] = useState(false);
  const { user, profile, profileError, isAdmin, guest, signOut, supabase } = useAuth();
  const { streakData, currentStreak: streak, loading: statsLoading } = useStudentStats();
  const { t, language, theme } = useThemeLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const menuButtonRef = useRef(null);
  const assessmentActive = /^\/(?:quiz|test|exams?)(?:\/|$)/i.test(location.pathname);
  const visibleSections = sections.filter(({ key }) => !(assessmentActive && key === 'toolbox'));
  const name = profile?.full_name || profile?.name || 'Learner';

  // Global Offline Auto-Submit Recovery: flush any zyvra_submitted_backup_* payloads on online reconnect
  useEffect(() => {
    if (!supabase || !user?.id) return undefined;
    let active = true;
    let toastTimer = null;

    const runRecovery = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const recovered = await recoverOfflineSubmittedBackups({
        supabase,
        onRecovered: () => {
          if (!active) return;
          setRecoveredAttemptToast(true);
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(() => {
            if (active) setRecoveredAttemptToast(false);
          }, 5000);
        }
      });
      if (recovered.length > 0 && typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new window.CustomEvent('zyvra:test-submitted'));
      }
    };

    void runRecovery();
    window.addEventListener('online', runRecovery);
    return () => {
      active = false;
      window.removeEventListener('online', runRecovery);
      if (toastTimer) clearTimeout(toastTimer);
    };
  }, [supabase, user?.id]);

  // Real unread notification count for header bell dot
  useEffect(() => {
    let active = true;
    const computeUnread = async () => {
      if (!supabase) {
        if (active) setUnreadNotificationsCount(0);
        return;
      }
      try {
        const { data, error } = await supabase
          .from('platform_settings')
          .select('key,setting_key,value,setting_value')
          .or('key.eq.platform_announcements,setting_key.eq.platform_announcements');

        if (error || !active) return;
        const row = data?.[0];
        const val = row?.setting_value !== undefined ? row.setting_value : row?.value;
        const audience = new Set((profile?.target_exams || []).map((exam) => String(exam).toLowerCase()));
        const list = (Array.isArray(val) ? val : []).filter((notice) =>
          !notice.audience || String(notice.audience).toLowerCase() === 'all' || audience.has(String(notice.audience).toLowerCase())
        );

        let readSet = new Set();
        try {
          const storageKey = `zyvra_read_announcement_ids:${user?.id || 'guest'}`;
          readSet = new Set(JSON.parse(localStorage.getItem(storageKey) || '[]'));
        } catch { /* ignore malformed storage */ }

        if (active) {
          setUnreadNotificationsCount(list.filter((n) => !readSet.has(n.id)).length);
        }
      } catch {
        if (active) setUnreadNotificationsCount(0);
      }
    };

    void computeUnread();
    const handleUpdate = () => { void computeUnread(); };
    window.addEventListener('zyvra:notifications-updated', handleUpdate);
    return () => {
      active = false;
      window.removeEventListener('zyvra:notifications-updated', handleUpdate);
    };
  }, [supabase, user?.id, profile?.target_exams]);

  const navKeys = {
    '/analytics': 'analytics', '/explore': 'exploreExams', '/profile': 'profileSettings'
  };
  const linkLabel = (item) => item.key ? t(item.key) : t(navKeys[item.to]) || item.label;
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const closeSidebar = () => {
    closeDrawer();
    setSidebarCollapsed(true);
  };
  const openSidebar = () => {
    setSidebarCollapsed(false);
    if (window.matchMedia('(max-width: 760px)').matches) {
      setDrawerOpen(true);
    }
  };

  // Never keep the sidebar drawer open across route navigations or desktop/mobile resize
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(max-width: 760px)');
    setIsMobileViewport(mq.matches);
    const handleViewportChange = (e) => {
      setIsMobileViewport(e.matches);
      if (!e.matches) setDrawerOpen(false);
    };
    mq.addEventListener?.('change', handleViewportChange);
    return () => mq.removeEventListener?.('change', handleViewportChange);
  }, []);

  useEffect(() => {
    if (sidebarCollapsed) menuButtonRef.current?.focus();
  }, [sidebarCollapsed]);

  const logout = async () => {
    try {
      await signOut();
      navigate('/auth');
    } catch (error) {
      console.error('Unable to sign out:', error);
    }
  };

  const [exitToastVisible, setExitToastVisible] = useState(false);
  const lastBackPressTimeRef = useRef(0);
  const exitToastTimerRef = useRef(null);
  const drawerOpenRef = useRef(drawerOpen);
  useEffect(() => {
    drawerOpenRef.current = drawerOpen;
  }, [drawerOpen]);

  // Wire hardware back & Escape key for sidebar drawer
  useModalBack(drawerOpen, closeDrawer, 'sidebar-drawer');

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') closeDrawer();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [drawerOpen, closeDrawer]);

  // Android Double-Back to Exit on Root Home Tab ('/')
  useEffect(() => {
    if (location.pathname !== '/' || typeof window === 'undefined') return undefined;

    // Push sentinel state so hardware back triggers popstate instead of instantly closing the app
    try {
      window.history.pushState({ zyvraHomeGuard: true }, '', window.location.href);
    } catch { /* history pushState unavailable */ }

    const handlePopState = () => {
      // 1. If any modal, dialog, or drawer is active or pop is suppressed, ignore
      if (
        window.__zyvra_suppress_modal_pop ||
        document.querySelector('[role="dialog"]') ||
        document.querySelector('.drawer-open') ||
        drawerOpenRef.current
      ) {
        return;
      }

      // 2. Check time since last back press
      const now = Date.now();
      if (lastBackPressTimeRef.current > 0 && now - lastBackPressTimeRef.current < 2000) {
        // Double back pressed within 2 seconds: let browser exit / navigate back
        lastBackPressTimeRef.current = 0;
        setExitToastVisible(false);
        window.history.back();
        return;
      }

      // 3. First back press on Home: trap and prompt user
      lastBackPressTimeRef.current = now;
      setExitToastVisible(true);

      // Re-push sentinel state so the next back press is also captured
      try {
        window.history.pushState({ zyvraHomeGuard: true }, '', window.location.href);
      } catch { /* history pushState unavailable */ }

      if (exitToastTimerRef.current) {
        clearTimeout(exitToastTimerRef.current);
      }
      exitToastTimerRef.current = setTimeout(() => {
        setExitToastVisible(false);
      }, 2000);
    };

    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (exitToastTimerRef.current) {
        clearTimeout(exitToastTimerRef.current);
      }
    };
  }, [location.pathname]);

  const { swipeHandlers: sidebarSwipeHandlers } = useSwipeGesture({
    dragVisual: false,
    disabled: !drawerOpen,
    onSwipeLeft: closeDrawer
  });

  return (
    <div className={`app-shell student-app-shell min-h-screen ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {drawerOpen && <button className="drawer-scrim" aria-label="Close navigation" onClick={closeDrawer} />}
      <aside id="student-sidebar" className={`student-sidebar ${drawerOpen ? 'drawer-open' : ''}`} {...sidebarSwipeHandlers}>
        <div className="sidebar-brand">
          <BrandLogo />
          <button
            type="button"
            className="icon-button drawer-close ml-auto min-w-[44px] min-h-[44px]"
            onClick={closeSidebar}
            aria-label={language === 'hi' ? 'साइडबार बंद करें' : 'Close sidebar'}
            title={language === 'hi' ? 'साइडबार बंद करें' : 'Close sidebar'}
          >
            <X size={19} />
          </button>
        </div>
        <div className="sidebar-caption">{language === 'hi' ? 'आपका अध्ययन क्षेत्र' : 'YOUR LEARNING SPACE'}</div>
        <nav className="side-nav">
          {visibleSections.map(({ to, Icon, ...item }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              replace={location.pathname !== '/'}
              onClick={closeDrawer}
              className={({ isActive }) => `side-link ${isActive ? 'active font-semibold' : ''}`}
            >
              <Icon size={17} />
              <span>{linkLabel(item)}</span>
              {location.pathname === to && <ChevronRight className="nav-chevron" size={15} />}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="focus-card border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/80 rounded-2xl p-3">
            <span className="focus-mark text-indigo-500 dark:text-indigo-400">✦</span>
            <strong className="text-[var(--text)] text-sm block mt-1">
              {language === 'hi' ? 'एकाग्रता, सटीक अभ्यास, परिणाम।' : 'Focus, deliberate practice, results.'}
            </strong>
            <span className="text-[var(--muted)] text-xs sm:text-sm">
              {language === 'hi' ? 'आपका अगला सत्र बस एक टैप दूर है।' : 'Your next session is one tap away.'}
            </span>
          </div>

          {/* Quick Preference Controls in Drawer for Mobile Ease */}
          <div className="flex sm:hidden items-center justify-between p-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 mt-3">
            <div className="flex items-center gap-2">
              <LanguageToggle />
              <span className="text-[11px] text-slate-700 dark:text-slate-300 font-semibold">{language === 'hi' ? 'भाषा (Hindi)' : 'Language (EN)'}</span>
            </div>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <span className="text-[11px] text-slate-700 dark:text-slate-300 font-semibold">
                {language === 'hi' ? (theme === 'light' ? 'लाइट' : 'डार्क') : (theme === 'light' ? 'Light' : 'Dark')}
              </span>
            </div>
          </div>

          <div className="sidebar-account flex items-center gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-700/60 mt-3">
            <div className="avatar w-8 h-8 rounded-full bg-indigo-600 flex items-center justify-center font-bold text-white text-xs shadow-xs">
              {name.slice(0, 1).toUpperCase()}
            </div>
            <div className="account-copy flex-1 min-w-0">
              <strong className="text-[var(--text)] text-sm block truncate">
                {guest ? (language === 'hi' ? 'डेमो छात्र' : 'Demo learner') : name}
              </strong>
              <span className="text-[var(--muted)] text-xs">
                {guest ? (language === 'hi' ? 'अतिथि प्रवेश' : 'Guest access') : (language === 'hi' ? 'छात्र खाता' : 'Student account')}
              </span>
            </div>
            <button
              type="button"
              className="icon-button min-w-[44px] min-h-[44px] text-slate-500 hover:text-rose-500 dark:text-slate-400 dark:hover:text-rose-400 transition-colors"
              aria-label="Sign out"
              onClick={logout}
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar student-topbar bg-white/95 dark:bg-slate-950/95 backdrop-blur-md z-30 !px-2 sm:!px-4">
          <div className="topbar-left flex items-center gap-1 sm:gap-2 min-w-0">
            <button
              ref={menuButtonRef}
              type="button"
              className="icon-button mobile-menu shrink-0 -ml-1 min-w-[44px] min-h-[44px] flex items-center justify-center"
              onClick={openSidebar}
              aria-controls="student-sidebar"
              aria-expanded={isMobileViewport ? drawerOpen : !sidebarCollapsed}
              aria-label={language === 'hi' ? 'साइडबार खोलें' : 'Open sidebar'}
              title={language === 'hi' ? 'साइडबार खोलें' : 'Open sidebar'}
            >
              <Menu size={20} />
            </button>
            <div className="mobile-brand flex items-center shrink-0 whitespace-nowrap">
              <BrandLogo imageSrc="/logo-mark.png" wordmarkClassName="mobile-student-wordmark" />
            </div>
          </div>

          <div className="topbar-actions flex items-center gap-1 sm:gap-2 shrink-0">
            <span className="student-header-preference hidden sm:inline-flex items-center shrink-0"><LanguageToggle /></span>

            {/* Study Streak Badge - "<streak> day" without stray dots */}
            <button
              type="button"
              onClick={() => setStreakModalOpen(true)}
              className={`student-streak-shortcut h-11 min-h-[44px] min-w-[44px] flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 rounded-xl text-xs font-black transition-colors cursor-pointer border shrink-0 ${
                streak > 0
                  ? 'bg-orange-500/10 border-orange-500/30 text-orange-600 dark:text-orange-400 hover:bg-orange-500/20'
                  : 'bg-slate-100 dark:bg-slate-800/80 border-slate-300 dark:border-slate-700/60 text-slate-600 dark:text-slate-300 hover:border-orange-500/40'
              }`}
              title={language === 'hi' ? `${streak} दिन की अध्ययन स्ट्रीक (विस्तार देखें)` : `${streak} day study streak (click for details)`}
              aria-label="View daily study streak"
            >
              {streak > 0 ? (
                <AnimatedLottieIcon
                  animationData={fireAnimationData}
                  size={20}
                  fallback={<Flame size={16} className="fill-orange-500 text-orange-500 shrink-0" />}
                />
              ) : (
                <Flame size={16} className="text-slate-400 shrink-0" />
              )}
              {statsLoading ? (
                <span className="inline-block h-3.5 w-8 rounded bg-slate-400/30 animate-pulse" aria-hidden="true" />
              ) : (
                <span className="font-extrabold tabular-nums whitespace-nowrap">
                  <span className="sm:hidden">
                    {profileError && !streak ? '—' : `${streak}${language === 'hi' ? ' दिन' : 'd'}`}
                  </span>
                  <span className="hidden sm:inline">
                    {profileError && !streak ? '—' : `${streak} ${language === 'hi' ? 'दिन' : streak === 1 ? 'day' : 'days'}`}
                  </span>
                </span>
              )}
            </button>

            <span className="inline-flex items-center justify-center min-w-[44px] min-h-[44px]">
              <ThemeToggle />
            </span>

            <NavLink
              className="notification-button relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl dark:bg-slate-800/80 bg-slate-100 hover:dark:bg-slate-700 hover:bg-slate-200 border dark:border-slate-700/60 border-slate-300 flex items-center justify-center text-slate-700 dark:text-slate-200 transition-colors shrink-0"
              aria-label={t('notifications')}
              to="/notifications"
            >
              <AnimatedLucideIcon
                icon={BellRing}
                size={18}
                color={unreadNotificationsCount > 0 ? '#f45b48' : 'currentColor'}
              />
              {unreadNotificationsCount > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#f45b48]" />
              )}
            </NavLink>

            {isAdmin && (
              <NavLink className="button admin-shortcut bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 dark:bg-indigo-900/60 dark:hover:bg-indigo-800/80 dark:text-indigo-200 dark:border-indigo-500/30 text-xs px-2.5 min-h-[44px] rounded-xl flex items-center gap-1.5" to="/admin" title={t('adminPanel')}>
                <Shield size={14} className="text-indigo-600 dark:text-indigo-400" />
                <span className="hidden sm:inline">{t('adminPanel')}</span>
              </NavLink>
            )}
          </div>
        </header>

        <main className="content-area student-page-content">
          <Outlet />
        </main>

        {/* Unified, persistent Bottom Navigation Bar for Student portal */}
        <StudentBottomNav />
      </div>

      {/* Daily Study Streak Detail Modal */}
      {streakModalOpen && (
        <Suspense fallback={null}>
          <DailyStreakModal
            isOpen={streakModalOpen}
            onClose={() => setStreakModalOpen(false)}
            streakData={streakData}
          />
        </Suspense>
      )}

      {/* Offline Auto-Submit Recovery Toast */}
      {recoveredAttemptToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 inset-x-0 mx-auto w-fit max-w-[90vw] z-50 px-4 py-2.5 rounded-full bg-emerald-600 text-white text-xs font-bold shadow-xl flex items-center gap-2 pointer-events-none"
        >
          <Zap size={14} className="shrink-0" />
          <span>
            {language === 'hi'
              ? 'ऑफ़लाइन टेस्ट स्वतः सबमिट और सिंक हो गया!'
              : 'Pending offline test was automatically submitted & synced!'}
          </span>
        </div>
      )}

      {/* Android Double-Back Exit Toast */}
      {exitToastVisible && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 inset-x-0 mx-auto w-fit max-w-[90vw] z-50 px-4 py-2.5 rounded-full dark:bg-[#1E293B] bg-slate-900 text-white text-xs font-bold shadow-xl border dark:border-slate-700/80 border-slate-700 flex items-center gap-2 animate-in fade-in slide-in-from-bottom-3 duration-200 pointer-events-none"
        >
          <Zap size={14} className="text-amber-400 shrink-0" />
          <span>
            {language === 'hi'
              ? 'ऐप से बाहर निकलने के लिए दोबारा बैक दबाएं'
              : 'Press back again to exit'}
          </span>
        </div>
      )}
    </div>
  );
}
