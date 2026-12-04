import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { Activity, Bell, CheckSquare, ChevronDown, ChevronRight, ClipboardList, Coins, FileQuestion, FileText, Gauge, LogOut, Menu, MessageCircle, PackageCheck, Search, Settings, ShieldCheck, ShoppingCart, Sparkles, Tag, Users, Wrench, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import useModalBack from '../../hooks/useModalBack';
import ThemeToggle from '../common/ThemeToggle';
import Admin2FAModal from '../admin/Admin2FAModal';

const navigationSections = [
  {
    title: 'Overview',
    items: [
      { to: '/admin', label: 'Dashboard', Icon: Gauge, end: true },
      { to: '/admin/reports', label: 'Reports & Analytics', Icon: Activity },
      { to: '/admin/launch-checklist', label: 'Launch Checklist', Icon: CheckSquare },
      { to: '/admin/settings', label: 'Settings & Audit', Icon: Settings }
    ]
  },
  {
    title: 'Academic & Content',
    items: [
      { to: '/admin/content', label: 'Content Manager', Icon: FileText },
      { to: '/admin/qbank', label: 'Question Bank', Icon: FileQuestion },
      { to: '/admin/tests', label: 'Test Manager', Icon: ClipboardList }
    ]
  },
  {
    title: 'Students & Support',
    items: [
      { to: '/admin/support', label: 'Support Chat', Icon: MessageCircle },
      { to: '/admin/users', label: 'Users & Access', Icon: Users },
      { to: '/admin/engagement', label: 'Banners & QotD', Icon: Sparkles },
      { to: '/admin/notifications', label: 'Notifications', Icon: Bell }
    ]
  },
  {
    title: 'Commerce & Tools',
    items: [
      { to: '/admin/orders', label: 'Orders & Payments', Icon: ShoppingCart },
      { to: '/admin/subscriptions', label: 'Subscriptions', Icon: PackageCheck },
      { to: '/admin/pricing', label: 'Pricing & Offers', Icon: Tag },
      { to: '/admin/coins', label: 'Zyvra Coins', Icon: Coins },
      { to: '/admin/tools', label: 'Tools (Toolbox)', Icon: Wrench }
    ]
  }
];

export default function AdminLayout() {
  const { profile, signOut } = useAuth();
  const [isMobileViewport, setIsMobileViewport] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches
  ));
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches
  ));
  const [isTwoFaOpen, setIsTwoFaOpen] = useState(false);
  const [navSearch, setNavSearch] = useState('');
  const [collapsedSections, setCollapsedSections] = useState({});

  const toggleSection = useCallback((title) => {
    setCollapsedSections((prev) => ({ ...prev, [title]: !prev[title] }));
  }, []);

  const filteredSections = useMemo(() => {
    const query = navSearch.trim().toLowerCase();
    if (!query) return navigationSections;
    return navigationSections
      .map((section) => ({
        ...section,
        items: section.items.filter((item) => item.label.toLowerCase().includes(query))
      }))
      .filter((section) => section.items.length > 0);
  }, [navSearch]);

  useEffect(() => {
    const breakpoint = window.matchMedia('(max-width: 760px)');
    const updateSidebarForViewport = (event) => {
      setIsMobileViewport(event.matches);
      setIsSidebarCollapsed(event.matches);
    };
    breakpoint.addEventListener('change', updateSidebarForViewport);
    return () => breakpoint.removeEventListener('change', updateSidebarForViewport);
  }, []);
  const toggleSidebar = () => setIsSidebarCollapsed((collapsed) => !collapsed);
  const closeSidebar = useCallback(() => {
    if (window.matchMedia('(max-width: 760px)').matches) setIsSidebarCollapsed(true);
  }, []);

  useModalBack(isMobileViewport && !isSidebarCollapsed, closeSidebar, 'admin-sidebar');

  useEffect(() => {
    if (!isMobileViewport || isSidebarCollapsed) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') closeSidebar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobileViewport, isSidebarCollapsed, closeSidebar]);
  return <div className="admin-shell">
    {!isSidebarCollapsed && <button type="button" className="drawer-scrim admin-drawer-scrim" aria-label="Close admin navigation" onClick={closeSidebar} />}
    <aside id="admin-navigation" className={`admin-sidebar ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <div className="admin-sidebar-inner">
        <div className="sidebar-brand admin-brand shrink-0 pb-3 mb-1 border-b border-slate-200 dark:border-slate-800/80">
          <NavLink to="/admin" onClick={closeSidebar} className="sidebar-brand">
            <img src="/logo-192.png" alt="Zyvra" className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl object-contain shadow-sm" />
            <div>ZYVRA<span>CONTROL CENTER</span></div>
          </NavLink>
          <button type="button" className="icon-button admin-sidebar-close min-w-[44px] min-h-[44px]" onClick={closeSidebar} aria-label="Close admin navigation">
            <X size={20} />
          </button>
        </div>
        <div className="px-2 pb-2 shrink-0">
          <div className="relative flex items-center">
            <Search size={14} className="absolute left-3 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder="Filter tools..."
              aria-label="Filter admin tools"
              className="w-full min-h-[44px] pl-8 pr-11 py-2 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 text-xs font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
            {navSearch && (
              <button
                type="button"
                onClick={() => setNavSearch('')}
                aria-label="Clear filter"
                className="absolute right-0 min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
        <nav className="side-nav admin-nav space-y-1.5 no-scrollbar">
          {filteredSections.length === 0 ? (
            <div className="px-3 py-4 text-xs text-slate-500 dark:text-slate-400 text-center">
              No matching tools
            </div>
          ) : (
            filteredSections.map((section) => {
              const isSearching = Boolean(navSearch.trim());
              const isCollapsed = !isSearching && Boolean(collapsedSections[section.title]);
              return (
                <div key={section.title} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleSection(section.title)}
                    aria-expanded={!isCollapsed}
                    className="w-full min-h-[44px] px-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-semibold rounded-lg transition-colors"
                  >
                    <span>{section.title}</span>
                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                  {!isCollapsed && section.items.map(({ to, label, Icon, end }) => (
                    <NavLink
                      key={to}
                      to={to}
                      end={end}
                      onClick={closeSidebar}
                      className={({ isActive }) => `side-link min-h-[44px] ${isActive ? 'active' : ''}`}
                    >
                      <Icon size={15} />
                      <span>{label}</span>
                    </NavLink>
                  ))}
                </div>
              );
            })
          )}
        </nav>
        <div className="admin-sidebar-footer shrink-0"><div className="health-dot" /> All systems operational</div>
      </div>
    </aside>
    <div className={`admin-main ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <header className="admin-topbar"><div>
        <button type="button" className="icon-button admin-sidebar-toggle min-w-[44px] min-h-[44px]" onClick={toggleSidebar} aria-label={isSidebarCollapsed ? 'Open admin navigation' : 'Toggle admin navigation'} aria-expanded={!isSidebarCollapsed} aria-controls="admin-navigation">
          <Menu size={20} />
        </button>
        <span className="eyebrow">Admin Control Center</span></div><div className="topbar-actions"><ThemeToggle /><button type="button" className="admin-2fa-topbar-btn min-h-[44px]" title="2FA Security (Google Authenticator)" onClick={() => setIsTwoFaOpen(true)}><ShieldCheck size={15} /><span className="hidden sm:inline">2FA Security</span></button><div className="admin-user"><div className="avatar">{(profile?.full_name || 'A').slice(0, 1).toUpperCase()}</div><span>{profile?.full_name || 'Administrator'}</span></div><button type="button" className="icon-button min-w-[44px] min-h-[44px]" title="Sign out" aria-label="Sign out" onClick={() => signOut().catch((error) => console.error('Unable to sign out:', error))}><LogOut size={17} /></button></div></header>
      <main className="admin-content"><Outlet /></main>
    </div>
    <Admin2FAModal isOpen={isTwoFaOpen} onClose={() => setIsTwoFaOpen(false)} />
  </div>;
}
