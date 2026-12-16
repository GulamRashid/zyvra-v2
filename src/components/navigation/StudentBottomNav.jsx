import { NavLink, useLocation } from 'react-router-dom';
import { ClipboardList, Compass, Home, User } from 'lucide-react';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';

const navItems = [
  { to: '/', key: 'home', labelEn: 'Home', labelHi: 'होम', Icon: Home },
  { to: '/tests', key: 'tests', labelEn: 'Tests', labelHi: 'टेस्ट', Icon: ClipboardList },
  { to: '/explore', key: 'explore', labelEn: 'Exams', labelHi: 'परीक्षाएं', Icon: Compass },
  { to: '/profile', key: 'profile', labelEn: 'Profile', labelHi: 'प्रोफ़ाइल', Icon: User }
];

export default function StudentBottomNav() {
  const { language } = useThemeLanguage();
  const location = useLocation();

  // Hide bottom nav during live quiz attempts to prevent distractions
  if (/^\/quiz\//.test(location.pathname)) {
    return null;
  }

  const getLabel = (item) => {
    return language === 'hi' ? item.labelHi : item.labelEn;
  };

  const isItemActive = (item) => {
    if (item.key === 'home') {
      return location.pathname === '/';
    }
    if (item.key === 'tests') {
      return location.pathname.startsWith('/tests') || location.pathname.startsWith('/quiz');
    }
    if (item.key === 'explore') {
      const isOrdersView = location.pathname.startsWith('/purchases') && location.search.includes('tab=orders');
      return location.pathname.startsWith('/explore') ||
             location.pathname.startsWith('/syllabus') ||
             location.pathname.startsWith('/notes') ||
             (location.pathname.startsWith('/purchases') && !isOrdersView) ||
             location.pathname.startsWith('/my-courses') ||
             location.pathname.startsWith('/courses') ||
             location.pathname.startsWith('/chapter') ||
             location.pathname.startsWith('/folder');
    }
    if (item.key === 'profile') {
      return location.pathname.startsWith('/profile') ||
             location.pathname.startsWith('/toolbox') ||
             (location.pathname.startsWith('/purchases') && location.search.includes('tab=orders')) ||
             location.pathname.startsWith('/wallet') ||
             location.pathname.startsWith('/bookmarks') ||
             location.pathname.startsWith('/analytics');
    }
    return false;
  };

  return (
    <nav
      className="student-bottom-nav fixed bottom-0 left-0 right-0 z-40 md:hidden dark:bg-[#0B1120]/90 bg-white/90 backdrop-blur-xl border-t dark:border-slate-800/80 border-slate-200/80 transition-colors duration-200 pb-[env(safe-area-inset-bottom,0px)] shadow-[0_-4px_20px_rgba(0,0,0,0.05)] dark:shadow-[0_-4px_25px_rgba(0,0,0,0.5)]"
      aria-label="Student Mobile Navigation"
    >
      <div className="max-w-md mx-auto px-2 py-1 grid grid-cols-4 gap-1">
        {navItems.map((item) => {
          const active = isItemActive(item);
          const Icon = item.Icon;
          const label = getLabel(item);

          return (
            <NavLink
              key={item.key}
              to={item.to}
              replace={location.pathname !== '/'}
              className={`relative flex min-h-[50px] flex-col items-center justify-center rounded-2xl py-1 text-[11px] font-semibold transition-colors touch-manipulation active:scale-95 ${
                active
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
              aria-current={active ? 'page' : undefined}
            >
              <div
                className={`p-1 rounded-xl transition-colors ${
                  active ? 'bg-indigo-500/15 dark:bg-indigo-400/20' : ''
                }`}
              >
                <Icon size={19} strokeWidth={active ? 2.4 : 1.7} className="shrink-0" />
              </div>
              <span className="truncate max-w-full leading-tight text-center tracking-tight mt-0.5">
                {label}
              </span>
              {active && (
                <span className="w-1 h-1 rounded-full bg-indigo-600 dark:bg-indigo-400 mt-0.5" />
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
