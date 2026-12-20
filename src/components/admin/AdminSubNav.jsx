import { NavLink } from 'react-router-dom';

export default function AdminSubNav({ items = [] }) {
  if (!items.length) return null;
  return (
    <nav
      aria-label="Section views"
      className="flex items-center gap-1.5 p-1 rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar mb-4 shadow-xs"
    >
      {items.map(({ to, label, end = false }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            `shrink-0 min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors inline-flex items-center ${
              isActive
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
            }`
          }
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
