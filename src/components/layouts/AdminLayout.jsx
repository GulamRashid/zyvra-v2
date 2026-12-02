import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { Activity, Bell, CheckSquare, ClipboardList, Coins, FileQuestion, FileText, Gauge, LogOut, Menu, MessageCircle, PackageCheck, Settings, ShieldCheck, ShoppingCart, Sparkles, Tag, Users, Wrench, X } from 'lucide-react';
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
        <nav className="side-nav admin-nav space-y-1.5 no-scrollbar">
          {navigationSections.map((section) => (
            <div key={section.title} className="space-y-0.5">
              <div className="sidebar-caption px-2 pt-1 pb-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                {section.title}
              </div>
              {section.items.map(({ to, label, Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  onClick={closeSidebar}
                  className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}
                >
                  <Icon size={15} />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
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
