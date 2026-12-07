import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, FolderPlus, Plus, Save, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { logAdminAction } from '../../lib/auditLog';
import { DEFAULT_HOME_HUB_ITEMS } from '../../lib/homeHubConfig';

const ICON_OPTIONS = [
  'Compass',
  'FileText',
  'BookOpen',
  'GraduationCap',
  'Target',
  'Wrench',
  'Sparkles',
  'Bookmark',
  'Trophy'
];

export default function HomeHubManagerCard() {
  const { user, supabase } = useAuth();
  const [items, setItems] = useState(() => DEFAULT_HOME_HUB_ITEMS.map((item) => ({ ...item })));
  const [loading, setLoading] = useState(Boolean(supabase));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [newTitleEn, setNewTitleEn] = useState('');
  const [newTitleHi, setNewTitleHi] = useState('');
  const [newSubtitleEn, setNewSubtitleEn] = useState('');
  const [newPath, setNewPath] = useState('/explore');
  const [newIcon, setNewIcon] = useState('Compass');

  useEffect(() => {
    if (!supabase) return undefined;
    let active = true;

    const loadConfig = async () => {
      setLoading(true);
      try {
        const { data, error: fetchError } = await supabase
          .from('platform_settings')
          .select('setting_value, value')
          .or('setting_key.eq.home_hub_config,key.eq.home_hub_config')
          .order('updated_at', { ascending: false, nullsFirst: false })
          .limit(1);

        if (!active) return;
        if (!fetchError && Array.isArray(data) && data[0]) {
          const raw = data[0].setting_value ?? data[0].value;
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (Array.isArray(parsed?.items) && parsed.items.length > 0) {
            const byId = new Map(DEFAULT_HOME_HUB_ITEMS.map((d) => [d.id, { ...d }]));
            parsed.items.forEach((custom, idx) => {
              if (!custom?.id) return;
              const prev = byId.get(custom.id) || {};
              byId.set(custom.id, {
                ...prev,
                ...custom,
                order: Number.isFinite(Number(custom.order)) ? Number(custom.order) : 10 + idx
              });
            });
            setItems([...byId.values()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99)));
          }
        }
      } catch (err) {
        if (active) setError(err.message || 'Unable to load Home Hub config.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadConfig();
    return () => {
      active = false;
    };
  }, [supabase]);

  const updateItemField = (id, field, value) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
  };

  const moveItem = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next.map((item, idx) => ({ ...item, order: idx + 2 }));
    });
  };

  const removeCustomItem = (id) => {
    if (DEFAULT_HOME_HUB_ITEMS.some((d) => d.id === id)) return;
    setItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleAddItem = (e) => {
    e.preventDefault();
    const titleEn = newTitleEn.trim();
    const path = newPath.trim();
    if (!titleEn || !path) return;
    const slug = titleEn.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `custom_${Date.now()}`;
    const id = items.some((i) => i.id === slug) ? `${slug}_${Date.now()}` : slug;
    setItems((prev) => [
      ...prev,
      {
        id,
        titleEn,
        titleHi: newTitleHi.trim() || titleEn,
        subtitleEn: newSubtitleEn.trim(),
        subtitleHi: newSubtitleEn.trim(),
        path: path.startsWith('/') ? path : `/${path}`,
        icon: newIcon,
        order: prev.length + 2,
        enabled: true
      }
    ]);
    setNewTitleEn('');
    setNewTitleHi('');
    setNewSubtitleEn('');
    setNewPath('/explore');
  };

  const handleSave = async () => {
    if (!supabase) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const normalized = items.map((item, idx) => ({
        ...item,
        order: Number.isFinite(Number(item.order)) ? Number(item.order) : idx + 2
      }));
      const configValue = { items: normalized };
      const payload = {
        key: 'home_hub_config',
        setting_key: 'home_hub_config',
        value: configValue,
        setting_value: configValue,
        updated_at: new Date().toISOString()
      };
      let { error: saveError } = await supabase.from('platform_settings').upsert(payload, { onConflict: 'setting_key' });
      if (saveError) {
        const fb = await supabase.from('platform_settings').upsert(payload, { onConflict: 'key' });
        if (fb.error) throw fb.error;
      }
      await logAdminAction(supabase, {
        actor: user,
        action: 'update_home_hub_config',
        targetType: 'platform_settings',
        targetId: 'home_hub_config',
        details: { itemCount: normalized.length }
      });
      setMessage('Home Hub configuration saved.');
    } catch (err) {
      setError(err.message || 'Unable to save Home Hub configuration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="panel-card p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="eyebrow">STUDENT HOME HUB &amp; NOTES</div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Home Hub Rows &amp; Folder Notes Controls
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Add, reorder, edit, or toggle custom Home Hub rows. Note folders, PDFs, and Free/Paid (₹) pricing are managed in Content &amp; Pricing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/content"
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-indigo-500/40"
          >
            <FolderPlus size={14} />
            <span>Manage Notes &amp; Folders</span>
          </Link>
          <Link
            to="/admin/pricing"
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-indigo-500/40"
          >
            <span>Set Free / Paid (₹)</span>
          </Link>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-60"
          >
            <Save size={14} />
            <span>{saving ? 'Saving...' : 'Save Hub'}</span>
          </button>
        </div>
      </div>

      {error && <div className="feedback error-feedback">{error}</div>}
      {message && <div className="feedback success-feedback">{message}</div>}

      <div className="space-y-3">
        {items.map((item, idx) => {
          const isBuiltIn = DEFAULT_HOME_HUB_ITEMS.some((d) => d.id === item.id);
          return (
            <div
              key={item.id}
              className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.enabled !== false}
                      onChange={(e) => updateItemField(item.id, 'enabled', e.target.checked)}
                    />
                    <span>{item.id}</span>
                  </label>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => moveItem(idx, -1)}
                    disabled={idx === 0}
                    aria-label="Move up"
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40"
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveItem(idx, 1)}
                    disabled={idx === items.length - 1}
                    aria-label="Move down"
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40"
                  >
                    <ArrowDown size={14} />
                  </button>
                  {!isBuiltIn && (
                    <button
                      type="button"
                      onClick={() => removeCustomItem(item.id)}
                      aria-label="Remove custom row"
                      className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                <input
                  type="text"
                  className="text-input"
                  value={item.titleEn || ''}
                  onChange={(e) => updateItemField(item.id, 'titleEn', e.target.value)}
                  placeholder="Title (EN)"
                />
                <input
                  type="text"
                  className="text-input"
                  value={item.titleHi || ''}
                  onChange={(e) => updateItemField(item.id, 'titleHi', e.target.value)}
                  placeholder="Title (HI)"
                />
                <input
                  type="text"
                  className="text-input"
                  value={item.subtitleEn || ''}
                  onChange={(e) => updateItemField(item.id, 'subtitleEn', e.target.value)}
                  placeholder="Subtitle (EN)"
                />
                <input
                  type="text"
                  className="text-input"
                  value={item.path || ''}
                  onChange={(e) => updateItemField(item.id, 'path', e.target.value)}
                  placeholder="/route"
                />
                <select
                  className="text-input"
                  value={item.icon || 'Compass'}
                  onChange={(e) => updateItemField(item.id, 'icon', e.target.value)}
                >
                  {ICON_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add New Custom Hub Row */}
      <form onSubmit={handleAddItem} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="text-xs font-bold text-slate-700 dark:text-slate-300">Add Custom Home Hub Row</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <input
            type="text"
            className="text-input"
            value={newTitleEn}
            onChange={(e) => setNewTitleEn(e.target.value)}
            placeholder="Title EN (e.g. Current Affairs)"
          />
          <input
            type="text"
            className="text-input"
            value={newTitleHi}
            onChange={(e) => setNewTitleHi(e.target.value)}
            placeholder="Title HI (e.g. करेंट अफेयर्स)"
          />
          <input
            type="text"
            className="text-input"
            value={newSubtitleEn}
            onChange={(e) => setNewSubtitleEn(e.target.value)}
            placeholder="Subtitle"
          />
          <input
            type="text"
            className="text-input"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            placeholder="Route (e.g. /explore)"
          />
          <div className="flex gap-2">
            <select
              className="text-input flex-1"
              value={newIcon}
              onChange={(e) => setNewIcon(e.target.value)}
            >
              {ICON_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold shrink-0"
            >
              <Plus size={14} />
              <span>Add</span>
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
