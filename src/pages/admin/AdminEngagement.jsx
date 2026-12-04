import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Sparkles,
  Tag,
  Calendar,
  Plus,
  Pencil,
  Trash2,
  Eye,
  EyeOff,
  Upload,
  Check,
  Search,
  Coins,
  RefreshCw
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { uploadAsset } from '../../lib/storage';
import UploadGuide from '../../components/common/UploadGuide';
import MathRenderer from '../../components/common/MathRenderer';

const ROUTE_PRESETS = [
  { label: 'Explore Exams', path: '/explore' },
  { label: 'Test Hub', path: '/tests' },
  { label: 'Student Wallet', path: '/wallet' },
  { label: 'Toolbox', path: '/toolbox' },
  { label: 'Profile / Referral', path: '/profile' }
];

export default function AdminEngagement() {
  const [activeTab, setActiveTab] = useState('banners'); // 'banners' | 'qotd'

  // ==========================================
  // BANNERS STATE
  // ==========================================
  const [banners, setBanners] = useState([]);
  const [bannersLoading, setBannersLoading] = useState(true);
  const [bannerModalOpen, setBannerModalOpen] = useState(false);
  const [editingBanner, setEditingBanner] = useState(null);
  const [bannerForm, setBannerForm] = useState({
    badge_text: 'NEW MOCK',
    title: '',
    alt_text: '',
    subtitle: '',
    cta_text: 'Explore Now',
    cta_link: '/explore',
    show_text_overlay: true,
    text_color: '#FFFFFF',
    overlay_opacity: 75,
    start_date: '',
    end_date: '',
    target_audience: 'all',
    custom_image_url: '',
    is_active: true,
    display_order: 0
  });
  const [bannerSaving, setBannerSaving] = useState(false);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [bannerError, setBannerError] = useState('');
  const bannerFileInputRef = useRef(null);

  // ==========================================
  // QUESTION OF THE DAY (QotD) STATE
  // ==========================================
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [activeChallenge, setActiveChallenge] = useState(null);
  const [challengeLoading, setChallengeLoading] = useState(false);
  const [rewardCoins, setRewardCoins] = useState(10);
  const [recentChallenges, setRecentChallenges] = useState([]);

  // Question search
  const [questionSearch, setQuestionSearch] = useState('');
  const [questionResults, setQuestionResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [selectedQuestion, setSelectedQuestion] = useState(null);
  const [challengeSaving, setChallengeSaving] = useState(false);
  const [qotdFeedback, setQotdFeedback] = useState({ type: '', text: '' });

  // ==========================================
  // LOAD BANNERS
  // ==========================================
  const fetchBanners = useCallback(async () => {
    if (!supabase) return;
    setBannersLoading(true);
    try {
      const { data, error } = await supabase
        .from('promotional_banners')
        .select('*')
        .order('display_order', { ascending: true })
        .order('created_at', { ascending: false });

      if (error) throw error;
      setBanners(data || []);
    } catch (err) {
      console.error('Error fetching banners:', err);
    } finally {
      setBannersLoading(false);
    }
  }, []);

  // ==========================================
  // LOAD QotD FOR SELECTED DATE
  // ==========================================
  const fetchChallengeForDate = useCallback(async (date) => {
    if (!supabase) return;
    setChallengeLoading(true);
    setQotdFeedback({ type: '', text: '' });
    try {
      const { data, error } = await supabase
        .from('daily_challenges')
        .select('*, question:questions(*)')
        .eq('target_date', date)
        .maybeSingle();

      if (error) throw error;
      setActiveChallenge(data);
      if (data) {
        setSelectedQuestion(data.question);
        setRewardCoins(data.reward_coins || 10);
      } else {
        setSelectedQuestion(null);
        setRewardCoins(10);
      }
    } catch (err) {
      console.error('Error fetching challenge:', err);
    } finally {
      setChallengeLoading(false);
    }
  }, []);

  // Load recent challenges overview
  const fetchRecentChallenges = useCallback(async () => {
    if (!supabase) return;
    try {
      const { data, error } = await supabase
        .from('daily_challenges')
        .select('id, target_date, reward_coins, question:questions(id, question_text, subject)')
        .order('target_date', { ascending: false })
        .limit(10);

      if (error) throw error;
      setRecentChallenges(data || []);
    } catch (err) {
      console.error('Error loading recent challenges:', err);
    }
  }, []);

  useEffect(() => {
    fetchBanners();
    fetchChallengeForDate(selectedDate);
    fetchRecentChallenges();
  }, [fetchBanners, fetchChallengeForDate, fetchRecentChallenges, selectedDate]);

  // Search questions for QotD
  useEffect(() => {
    if (!questionSearch.trim() || !supabase) {
      setQuestionResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchLoading(true);
      try {
        const query = questionSearch.trim();
        const safeQuery = query.replace(/[,()]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!safeQuery) {
          setQuestionResults([]);
          setSearchLoading(false);
          return;
        }
        const { data, error } = await supabase
          .from('questions')
          .select('id, question_text, question_text_hi, subject, topic, correct_answer, options')
          .or(`question_text.ilike.%${safeQuery}%,subject.ilike.%${safeQuery}%,topic.ilike.%${safeQuery}%`)
          .limit(8);

        if (error) throw error;
        setQuestionResults(data || []);
      } catch (err) {
        console.error('Error searching questions:', err);
      } finally {
        setSearchLoading(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [questionSearch]);

  // ==========================================
  // BANNER ACTIONS
  // ==========================================
  const handleOpenCreateBanner = () => {
    setEditingBanner(null);
    setBannerForm({
      badge_text: 'NEW MOCK',
      title: '',
      alt_text: '',
      subtitle: '',
      cta_text: 'Explore Now',
      cta_link: '/explore',
      show_text_overlay: true,
      text_color: '#FFFFFF',
      overlay_opacity: 75,
      start_date: '',
      end_date: '',
      target_audience: 'all',
      custom_image_url: '',
      is_active: true,
      display_order: banners.length
    });
    setBannerError('');
    setBannerModalOpen(true);
  };

  const handleOpenEditBanner = (banner) => {
    setEditingBanner(banner);
    setBannerForm({
      badge_text: banner.badge_text || '',
      title: banner.title || '',
      alt_text: banner.alt_text || '',
      subtitle: banner.subtitle || '',
      cta_text: banner.cta_text || 'Explore Now',
      cta_link: banner.cta_link || '/explore',
      show_text_overlay: banner.show_text_overlay !== false && banner.banner_mode !== 'full_image',
      text_color: banner.text_color || '#FFFFFF',
      overlay_opacity: banner.overlay_opacity ?? 75,
      start_date: banner.start_date ? String(banner.start_date).slice(0, 10) : '',
      end_date: banner.end_date ? String(banner.end_date).slice(0, 10) : '',
      target_audience: banner.target_audience || 'all',
      custom_image_url: banner.custom_image_url || '',
      is_active: banner.is_active ?? true,
      display_order: banner.display_order ?? 0
    });
    setBannerError('');
    setBannerModalOpen(true);
  };

  const handleCustomImageUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setBannerError('');
    setBannerUploading(true);
    try {
      const result = await uploadAsset(file, {
        folder: 'banners',
        allowedExtensions: ['svg', 'png', 'webp', 'jpg', 'jpeg'],
        maxSizeBytes: 300 * 1024 // 300 KB max limit
      });
      setBannerForm((prev) => ({
        ...prev,
        custom_image_url: result.url
      }));
    } catch (err) {
      setBannerError(err.message || 'Image upload failed.');
    } finally {
      setBannerUploading(false);
      if (bannerFileInputRef.current) bannerFileInputRef.current.value = '';
    }
  };

  const handleSaveBanner = async (e) => {
    e.preventDefault();
    if (!bannerForm.title.trim()) {
      setBannerError('Banner title is required.');
      return;
    }
    if (!bannerForm.cta_link.trim()) {
      setBannerError('Call to action link is required.');
      return;
    }

    setBannerSaving(true);
    setBannerError('');
    try {
      const payload = {
        badge_text: bannerForm.badge_text?.trim() || '',
        title: bannerForm.title.trim(),
        alt_text: bannerForm.alt_text?.trim() || null,
        subtitle: bannerForm.subtitle?.trim() || '',
        cta_text: bannerForm.cta_text?.trim() || 'Explore Now',
        cta_link: bannerForm.cta_link.trim(),
        show_text_overlay: Boolean(bannerForm.show_text_overlay),
        banner_mode: bannerForm.show_text_overlay ? 'card' : 'full_image',
        text_color: bannerForm.text_color || '#FFFFFF',
        overlay_opacity: Math.max(0, Math.min(100, Number(bannerForm.overlay_opacity ?? 75))),
        start_date: bannerForm.start_date ? new Date(`${bannerForm.start_date}T00:00:00Z`).toISOString() : null,
        end_date: bannerForm.end_date ? new Date(`${bannerForm.end_date}T23:59:59Z`).toISOString() : null,
        target_audience: bannerForm.target_audience?.trim() || 'all',
        custom_image_url: bannerForm.custom_image_url || null,
        is_active: bannerForm.is_active,
        display_order: Number(bannerForm.display_order) || 0,
        updated_at: new Date().toISOString()
      };

      if (editingBanner) {
        const { error } = await supabase
          .from('promotional_banners')
          .update(payload)
          .eq('id', editingBanner.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('promotional_banners')
          .insert([payload]);
        if (error) throw error;
      }

      setBannerModalOpen(false);
      fetchBanners();
    } catch (err) {
      setBannerError(err.message || 'Failed to save promotional banner.');
    } finally {
      setBannerSaving(false);
    }
  };

  const handleToggleBannerActive = async (banner) => {
    try {
      const { error } = await supabase
        .from('promotional_banners')
        .update({ is_active: !banner.is_active, updated_at: new Date().toISOString() })
        .eq('id', banner.id);

      if (error) throw error;
      setBanners((prev) =>
        prev.map((b) => (b.id === banner.id ? { ...b, is_active: !b.is_active } : b))
      );
    } catch (err) {
      console.error('Error toggling banner:', err);
    }
  };

  const handleDeleteBanner = async (bannerId) => {
    if (!window.confirm('Are you sure you want to delete this promotional banner?')) return;
    try {
      const { error } = await supabase
        .from('promotional_banners')
        .delete()
        .eq('id', bannerId);

      if (error) throw error;
      setBanners((prev) => prev.filter((b) => b.id !== bannerId));
    } catch (err) {
      console.error('Error deleting banner:', err);
    }
  };

  // ==========================================
  // QotD ACTIONS
  // ==========================================
  const handleSaveChallenge = async () => {
    if (!selectedQuestion) {
      setQotdFeedback({ type: 'error', text: 'Please select a question from the question bank.' });
      return;
    }
    if (!selectedDate) {
      setQotdFeedback({ type: 'error', text: 'Please select a valid target date.' });
      return;
    }

    setChallengeSaving(true);
    setQotdFeedback({ type: '', text: '' });
    try {
      const payload = {
        target_date: selectedDate,
        question_id: selectedQuestion.id,
        reward_coins: Number(rewardCoins) || 10,
        updated_at: new Date().toISOString()
      };

      const { data, error } = await supabase
        .from('daily_challenges')
        .upsert(payload, { onConflict: 'target_date' })
        .select('*, question:questions(*)')
        .single();

      if (error) throw error;

      setActiveChallenge(data);
      setQotdFeedback({
        type: 'success',
        text: `Question of the Day for ${selectedDate} saved successfully (+${data.reward_coins} Coins)!`
      });
      fetchRecentChallenges();
    } catch (err) {
      setQotdFeedback({ type: 'error', text: err.message || 'Failed to save Daily Challenge.' });
    } finally {
      setChallengeSaving(false);
    }
  };

  const handleRemoveChallenge = async () => {
    if (!activeChallenge) return;
    if (!window.confirm(`Remove Question of the Day for ${selectedDate}?`)) return;

    setChallengeSaving(true);
    try {
      const { error } = await supabase
        .from('daily_challenges')
        .delete()
        .eq('id', activeChallenge.id);

      if (error) throw error;

      setActiveChallenge(null);
      setSelectedQuestion(null);
      setQotdFeedback({ type: 'success', text: `Challenge for ${selectedDate} removed.` });
      fetchRecentChallenges();
    } catch (err) {
      setQotdFeedback({ type: 'error', text: err.message || 'Failed to remove challenge.' });
    } finally {
      setChallengeSaving(false);
    }
  };

  return (
    <div className="min-h-screen dark:bg-[#0B1120] bg-[#F8FAFC] dark:text-slate-100 text-slate-800 p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold text-indigo-500 uppercase tracking-wider mb-1">
            <Sparkles size={14} />
            <span>Student Engagement Operations</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black dark:text-white text-slate-900 tracking-tight flex items-center gap-2">
            <span>Banners & Daily Challenge (QotD)</span>
          </h1>
          <p className="text-xs dark:text-slate-400 text-slate-600 mt-0.5">
            Manage interactive hero carousel slides and assign daily questions to incentivize student retention.
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex flex-wrap sm:flex-nowrap w-full sm:w-auto items-center p-1 rounded-2xl dark:bg-[#1E293B] bg-slate-200 border dark:border-slate-700/60 border-slate-300 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('banners')}
            className={`flex-1 sm:flex-initial justify-center px-3.5 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 transition-colors ${
              activeTab === 'banners'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Tag size={13} />
            <span>Promotional Banners ({banners.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('qotd')}
            className={`flex-1 sm:flex-initial justify-center px-3.5 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 transition-colors ${
              activeTab === 'qotd'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Calendar size={13} />
            <span>Question of the Day (QotD)</span>
          </button>
        </div>
      </div>

      {/* ======================================================== */}
      {/* TAB 1: PROMOTIONAL BANNERS */}
      {/* ======================================================== */}
      {activeTab === 'banners' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black uppercase tracking-wider dark:text-slate-300 text-slate-700">
              Active & Configured Banners
            </h2>
            <button
              type="button"
              onClick={handleOpenCreateBanner}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md transition-colors active:scale-95"
            >
              <Plus size={14} />
              <span>Add New Banner</span>
            </button>
          </div>

          {bannersLoading ? (
            <div className="p-8 text-center text-xs text-slate-400">Loading banners...</div>
          ) : banners.length === 0 ? (
            <div className="p-8 rounded-3xl dark:bg-[#1E293B]/60 bg-white border dark:border-slate-700/60 border-slate-200 text-center space-y-3">
              <Sparkles className="w-8 h-8 text-indigo-400 mx-auto opacity-70" />
              <div className="text-sm font-bold dark:text-white text-slate-800">
                No promotional banners created yet.
              </div>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Create announcements, test release alerts, or discount banners to display directly in the student dashboard.
              </p>
              <button
                type="button"
                onClick={handleOpenCreateBanner}
                className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Plus size={14} />
                <span>Create First Banner</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {banners.map((banner) => {
                const showOverlay = banner.show_text_overlay !== false && banner.banner_mode !== 'full_image';

                return (
                  <div
                    key={banner.id}
                    className={`rounded-3xl p-4 sm:p-5 flex flex-col justify-between space-y-3 border transition-colors ${
                      banner.is_active
                        ? 'dark:bg-[#1E293B] bg-white dark:border-slate-700/80 border-slate-200 shadow-md'
                        : 'dark:bg-[#1E293B]/40 bg-slate-100 dark:border-slate-800 border-slate-200 opacity-70'
                    }`}
                  >
                    <div>
                      {/* Top Row: Badge & Status */}
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {banner.badge_text && (
                            <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
                              {banner.badge_text}
                            </span>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full dark:bg-slate-800 bg-slate-100 text-slate-400 border dark:border-slate-700 border-slate-300">
                            {showOverlay ? '📝 Text Overlay' : '🖼️ Pure Artwork'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleBannerActive(banner)}
                            className={`p-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors ${
                              banner.is_active
                                ? 'text-emerald-400 hover:bg-emerald-500/10'
                                : 'text-slate-500 hover:bg-slate-700/40'
                            }`}
                            title={banner.is_active ? 'Click to Deactivate' : 'Click to Activate'}
                          >
                            {banner.is_active ? <Eye size={13} /> : <EyeOff size={13} />}
                            <span className="text-[10px]">{banner.is_active ? 'Active' : 'Hidden'}</span>
                          </button>
                        </div>
                      </div>

                      {/* Content & Artwork Preview */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-black dark:text-white text-slate-900 leading-snug line-clamp-2">
                            {banner.title}
                          </h3>
                          {banner.subtitle && showOverlay && (
                            <p className="text-xs dark:text-slate-400 text-slate-600 mt-1 line-clamp-2">
                              {banner.subtitle}
                            </p>
                          )}
                          <div className="mt-2 text-[11px] font-mono text-indigo-400 truncate">
                            🔗 {banner.cta_link}
                          </div>
                        </div>

                        {/* Full-bleed Banner Artwork Thumbnail */}
                        <div className="w-20 h-12 rounded-xl dark:bg-[#0F172A] bg-slate-100 border dark:border-slate-700 border-slate-200 overflow-hidden shrink-0 shadow-inner flex items-center justify-center">
                          {banner.custom_image_url ? (
                            <img
                              src={banner.custom_image_url}
                              alt=""
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full bg-indigo-50 dark:bg-slate-900 flex items-center justify-center text-[10px] text-indigo-700 dark:text-indigo-400 font-bold">
                              Grid
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Bottom Actions */}
                    <div className="pt-2 border-t dark:border-slate-700/60 border-slate-200 flex items-center justify-between text-xs">
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold tabular-nums">
                        Order: {banner.display_order}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit banner: ${banner.title || banner.id}`}
                          onClick={() => handleOpenEditBanner(banner)}
                          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl dark:hover:bg-slate-700 hover:bg-slate-200 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                          title="Edit Banner"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete banner: ${banner.title || banner.id}`}
                          onClick={() => handleDeleteBanner(banner.id)}
                          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl dark:hover:bg-rose-950/60 hover:bg-rose-100 text-rose-500 dark:text-rose-400 transition-colors"
                          title="Delete Banner"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 2: QUESTION OF THE DAY (QotD) */}
      {/* ======================================================== */}
      {activeTab === 'qotd' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Date & Assignment Editor (7 cols) */}
          <div className="lg:col-span-7 space-y-5">
            <div className="p-5 sm:p-6 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-700/60 border-slate-200 shadow-md space-y-4">
              <div className="flex items-center justify-between pb-3 border-b dark:border-slate-700/60 border-slate-200">
                <div className="flex items-center gap-2">
                  <Calendar size={18} className="text-amber-400" />
                  <span className="text-sm font-black dark:text-white text-slate-900">
                    Challenge Schedule & Question Assignment
                  </span>
                </div>
                {activeChallenge && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    Assigned
                  </span>
                )}
              </div>

              {/* Date & Reward Coins Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qotd-target-date" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Target Date
                  </label>
                  <input
                    id="qotd-target-date"
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label htmlFor="qotd-reward-coins" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Reward Coins
                  </label>
                  <div className="relative">
                    <Coins size={14} className="absolute left-3 top-2.5 text-amber-400" />
                    <input
                      id="qotd-reward-coins"
                      type="number"
                      min="1"
                      max="500"
                      value={rewardCoins}
                      onChange={(e) => setRewardCoins(Number(e.target.value))}
                      className="w-full pl-9 pr-3 py-2 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold text-amber-400 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                </div>
              </div>

              {/* Feedback Alert */}
              {qotdFeedback.text && (
                <div
                  className={`p-3 rounded-xl text-xs font-bold flex items-center justify-between border ${
                    qotdFeedback.type === 'success'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                  }`}
                >
                  <span>{qotdFeedback.text}</span>
                  <button type="button" onClick={() => setQotdFeedback({ type: '', text: '' })}>
                    ✕
                  </button>
                </div>
              )}

              {/* Current Assigned Question Preview */}
              {challengeLoading ? (
                <div className="p-4 text-center text-xs text-slate-400">Loading challenge...</div>
              ) : selectedQuestion ? (
                <div className="p-4 rounded-2xl dark:bg-[#0F172A] bg-slate-50 border dark:border-slate-700 border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-400">
                      {selectedQuestion.subject || 'General'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedQuestion(null)}
                      className="text-xs text-rose-400 hover:text-rose-300 font-bold"
                    >
                      Clear Selection
                    </button>
                  </div>

                  <div className="text-xs font-semibold dark:text-slate-200 text-slate-800 leading-relaxed">
                    <MathRenderer content={selectedQuestion.question_text} />
                  </div>

                  {/* Options snippet */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t dark:border-slate-800 border-slate-200">
                    {(selectedQuestion.options || []).map((opt, idx) => {
                      const letter = String.fromCharCode(65 + idx);
                      const isCorrect = letter === selectedQuestion.correct_answer;
                      const optText = typeof opt === 'string' ? opt : (opt?.en || opt?.text || '');

                      return (
                        <div
                          key={letter}
                          className={`p-1.5 rounded-lg text-[11px] flex items-center gap-1.5 ${
                            isCorrect
                              ? 'dark:bg-emerald-500/20 bg-emerald-50 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 font-bold'
                              : 'dark:bg-slate-900 bg-white text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <span className="w-4 h-4 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[10px] flex items-center justify-center font-bold shrink-0">
                            {letter}
                          </span>
                          <span className="truncate">{optText}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-2xl dark:bg-slate-900/60 bg-slate-50 border border-dashed dark:border-slate-700 border-slate-300 text-center text-xs text-slate-400">
                  No question assigned for this date yet. Search and select a question below.
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2 pt-2">
                {activeChallenge && (
                  <button
                    type="button"
                    onClick={handleRemoveChallenge}
                    disabled={challengeSaving}
                    className="px-3.5 py-2 rounded-xl bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-300 text-xs font-bold disabled:opacity-50"
                  >
                    Remove QotD
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSaveChallenge}
                  disabled={challengeSaving || !selectedQuestion}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black shadow-md transition-colors active:scale-95 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Check size={14} />
                  <span>{challengeSaving ? 'Saving...' : 'Save Daily Challenge'}</span>
                </button>
              </div>
            </div>

            {/* Search Question Selector */}
            <div className="p-5 sm:p-6 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-700/60 border-slate-200 shadow-md space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider dark:text-slate-300 text-slate-700">
                  Search Question Bank
                </span>
                <span className="text-[10px] text-slate-400">Type at least 2 characters</span>
              </div>

              <div className="relative">
                <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by question text, subject, or topic..."
                  value={questionSearch}
                  onChange={(e) => setQuestionSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-medium dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Search Results List */}
              <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-1">
                {searchLoading ? (
                  <div className="p-4 text-center text-xs text-slate-400">Searching questions...</div>
                ) : questionResults.length === 0 ? (
                  questionSearch.trim() ? (
                    <div className="p-4 text-center text-xs text-slate-400">No questions matched.</div>
                  ) : (
                    <div className="p-4 text-center text-xs text-slate-500">
                      Start typing to search and assign a question.
                    </div>
                  )
                ) : (
                  questionResults.map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setSelectedQuestion(q)}
                      className={`w-full text-left p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                        selectedQuestion?.id === q.id
                          ? 'bg-indigo-50 dark:bg-indigo-600/25 border-indigo-500 text-indigo-950 dark:text-white font-bold'
                          : 'dark:bg-slate-900/80 bg-slate-50 dark:border-slate-700/60 border-slate-200 hover:border-indigo-400 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span className="flex items-center justify-between text-[10px] text-indigo-400 font-bold mb-1">
                        <span>{q.subject || 'Question'}</span>
                        <span className="font-mono text-slate-400">Key: {q.correct_answer}</span>
                      </span>
                      <span className="line-clamp-2 block">
                        <MathRenderer content={q.question_text} />
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Recent & Upcoming Schedule (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            <div className="p-5 sm:p-6 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-700/60 border-slate-200 shadow-md space-y-3">
              <h3 className="text-xs font-black uppercase tracking-wider dark:text-slate-300 text-slate-700 flex items-center gap-1.5">
                <Calendar size={14} className="text-amber-400" />
                <span>Scheduled Challenges Overview</span>
              </h3>

              <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
                {recentChallenges.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    No challenges scheduled yet.
                  </div>
                ) : (
                  recentChallenges.map((c) => {
                    const isToday = c.target_date === todayStr;

                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedDate(c.target_date)}
                        className={`w-full text-left p-3 rounded-2xl border cursor-pointer transition-colors ${
                          selectedDate === c.target_date
                            ? 'dark:bg-indigo-600/20 border-indigo-500 shadow-sm'
                            : 'dark:bg-slate-900/70 bg-slate-50 dark:border-slate-700/60 border-slate-200 hover:dark:bg-slate-900'
                        }`}
                      >
                        <span className="flex items-center justify-between text-xs mb-1">
                          <span className="flex items-center gap-1.5">
                            <span className="font-bold dark:text-white text-slate-900 font-mono">
                              {c.target_date}
                            </span>
                            {isToday && (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-400">
                                Today
                              </span>
                            )}
                          </span>
                          <span className="text-[10px] font-bold text-amber-400 flex items-center gap-1">
                            <Coins size={11} /> +{c.reward_coins}
                          </span>
                        </span>
                        <span className="block text-[11px] dark:text-slate-400 text-slate-600 line-clamp-1">
                          {c.question?.question_text || 'Question linked'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* BANNER CREATE / EDIT MODAL */}
      {/* ======================================================== */}
      {bannerModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-lg p-6 rounded-3xl dark:bg-[#0B1120] bg-white border dark:border-slate-700 border-slate-300 dark:text-white text-slate-900 space-y-4 shadow-2xl my-8">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black flex items-center gap-2">
                <Sparkles size={18} className="text-indigo-400" />
                <span>{editingBanner ? 'Edit Promotional Banner' : 'Create Promotional Banner'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setBannerModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            {bannerError && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-bold">
                {bannerError}
              </div>
            )}

            <form onSubmit={handleSaveBanner} className="space-y-4">
              {/* 1. Full-Bleed Banner Background Upload */}
              <div className="space-y-2 p-3.5 rounded-2xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-800 border-slate-200">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs font-bold dark:text-slate-300 text-slate-700 block">
                      Banner Background Artwork (.svg, .png, .webp)
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Renders edge-to-edge as the full-bleed background for the banner card.
                    </span>
                  </div>

                  {bannerForm.custom_image_url && (
                    <button
                      type="button"
                      onClick={() => setBannerForm({ ...bannerForm, custom_image_url: '' })}
                      className="text-xs text-rose-400 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <input
                    type="file"
                    ref={bannerFileInputRef}
                    accept=".svg,.png,.webp,image/svg+xml,image/png,image/webp"
                    onChange={handleCustomImageUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={bannerUploading}
                    onClick={() => bannerFileInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    {bannerUploading ? (
                      <>
                        <RefreshCw size={13} className="animate-spin" />
                        <span>Uploading...</span>
                      </>
                    ) : (
                      <>
                        <Upload size={14} />
                        <span>{bannerForm.custom_image_url ? 'Replace Artwork' : 'Upload Banner Artwork'}</span>
                      </>
                    )}
                  </button>
                </div>

                {bannerForm.custom_image_url && (
                  <div className="w-full h-28 rounded-xl dark:bg-[#0F172A] bg-slate-200 border dark:border-slate-700 border-slate-300 overflow-hidden shadow-inner">
                    <img
                      src={bannerForm.custom_image_url}
                      alt="Banner Preview"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                <UploadGuide
                  formats=".svg (vector), .png, .webp"
                  dimensions="800×320 px (5:2 ratio recommended)"
                  maxSize="Max 300 KB"
                  notes="Full-bleed background artwork. Supports SVG vectors or optimized PNG/WebP images."
                />
              </div>

              {/* 2. Show Title & Subtitle Overlay Toggle */}
              <div className="p-3 rounded-2xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-800 border-slate-200">
                <div className="flex items-center gap-3">
                  <input
                    id="banner-show-text-overlay"
                    type="checkbox"
                    checked={bannerForm.show_text_overlay}
                    onChange={(e) => setBannerForm({ ...bannerForm, show_text_overlay: e.target.checked })}
                    className="w-4 h-4 accent-indigo-600 rounded cursor-pointer shrink-0"
                  />
                  <label htmlFor="banner-show-text-overlay" className="cursor-pointer select-none flex-1">
                    <span className="block text-xs font-bold dark:text-white text-slate-900">
                      Show Title & Subtitle Overlay
                    </span>
                    <span className="block text-[10px] text-slate-400 mt-0.5">
                      {bannerForm.show_text_overlay
                        ? 'Mode A: Dark gradient scrim with badge, title, subtitle & action button'
                        : 'Mode B: Pure background artwork with compact action button only (unobstructed graphic)'}
                    </span>
                  </label>
                </div>
              </div>

              {/* 3. Banner Title & Image Alt Text */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Banner Title {bannerForm.show_text_overlay ? '*' : '(Internal Name) *'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. UPSC Prelims 2026 Test Series"
                    value={bannerForm.title}
                    onChange={(e) => setBannerForm({ ...bannerForm, title: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label htmlFor="banner-alt-text" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Image Alt Text (Accessibility)
                  </label>
                  <input
                    id="banner-alt-text"
                    type="text"
                    placeholder="Describe the banner visual for screen readers"
                    value={bannerForm.alt_text}
                    onChange={(e) => setBannerForm({ ...bannerForm, alt_text: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {/* Overlay Scrim & Text Color Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="banner-overlay-opacity" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Overlay Scrim Opacity ({bannerForm.overlay_opacity}%)
                  </label>
                  <input
                    id="banner-overlay-opacity"
                    type="range"
                    min="0"
                    max="95"
                    step="5"
                    value={bannerForm.overlay_opacity}
                    onChange={(e) => setBannerForm({ ...bannerForm, overlay_opacity: Number(e.target.value) })}
                    className="w-full accent-indigo-600"
                  />
                </div>
                <div>
                  <label htmlFor="banner-text-color" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Overlay Text Colour
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="banner-text-color"
                      type="color"
                      value={bannerForm.text_color || '#FFFFFF'}
                      onChange={(e) => setBannerForm({ ...bannerForm, text_color: e.target.value })}
                      className="h-8 w-12 rounded-lg border dark:border-slate-700 border-slate-300 bg-transparent cursor-pointer"
                    />
                    <span className="text-xs font-mono text-slate-400">{bannerForm.text_color || '#FFFFFF'}</span>
                  </div>
                </div>
              </div>

              {/* Start / End Date & Audience Targeting */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label htmlFor="banner-start-date" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Start Date
                  </label>
                  <input
                    id="banner-start-date"
                    type="date"
                    value={bannerForm.start_date}
                    onChange={(e) => setBannerForm({ ...bannerForm, start_date: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="banner-end-date" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    End Date
                  </label>
                  <input
                    id="banner-end-date"
                    type="date"
                    value={bannerForm.end_date}
                    onChange={(e) => setBannerForm({ ...bannerForm, end_date: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="banner-target-audience" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Target Audience
                  </label>
                  <select
                    id="banner-target-audience"
                    value={bannerForm.target_audience}
                    onChange={(e) => setBannerForm({ ...bannerForm, target_audience: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900"
                  >
                    <option value="all">All Learners</option>
                    <option value="free">Free Users</option>
                    <option value="paid">Paid / Pass Holders</option>
                    <option value="bpsc">BPSC Aspirants</option>
                    <option value="ncert">NCERT Foundation</option>
                  </select>
                </div>
              </div>

              {/* 4. Text Overlay Fields (Badge & Subtitle) */}
              {bannerForm.show_text_overlay && (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="banner-badge-text" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                      Badge Tag (e.g. NEW MOCK, OFFER)
                    </label>
                    <input
                      id="banner-badge-text"
                      type="text"
                      placeholder="e.g. NEW MOCK"
                      value={bannerForm.badge_text}
                      onChange={(e) => setBannerForm({ ...bannerForm, badge_text: e.target.value })}
                      className="w-full px-3 py-1.5 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label htmlFor="banner-subtitle" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                      Subtitle / Description
                    </label>
                    <textarea
                      id="banner-subtitle"
                      rows="2"
                      placeholder="e.g. Full-length mock tests with bilingual solutions and rank prediction."
                      value={bannerForm.subtitle}
                      onChange={(e) => setBannerForm({ ...bannerForm, subtitle: e.target.value })}
                      className="w-full px-3 py-1.5 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-medium dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}

              {/* 5. Destination Link & CTA Button */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="banner-cta-link" className="text-xs font-bold dark:text-slate-300 text-slate-700 block">
                    Action Destination Link (`cta_link`) *
                  </label>
                  <span className="text-[10px] text-slate-400">Quick route:</span>
                </div>
                <div className="flex gap-1.5 flex-wrap mb-1.5">
                  {ROUTE_PRESETS.map((p) => (
                    <button
                      key={p.path}
                      type="button"
                      onClick={() => setBannerForm({ ...bannerForm, cta_link: p.path })}
                      className="px-2 py-0.5 rounded-lg text-[10px] font-bold dark:bg-slate-800 bg-slate-100 hover:bg-indigo-600 hover:text-white text-slate-700 dark:text-slate-300 transition-colors"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    id="banner-cta-link"
                    type="text"
                    required
                    placeholder="/explore, /tests, or /folder/..."
                    value={bannerForm.cta_link}
                    onChange={(e) => setBannerForm({ ...bannerForm, cta_link: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                  <input
                    aria-label="Button Text"
                    type="text"
                    placeholder="Button Text (e.g. Explore Now)"
                    value={bannerForm.cta_text}
                    onChange={(e) => setBannerForm({ ...bannerForm, cta_text: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {/* 6. Display Order & Active Toggle */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t dark:border-slate-800 border-slate-200">
                <div>
                  <label htmlFor="banner-display-order" className="text-xs font-bold dark:text-slate-300 text-slate-700 block mb-1">
                    Display Order
                  </label>
                  <input
                    id="banner-display-order"
                    type="number"
                    min="0"
                    value={bannerForm.display_order}
                    onChange={(e) => setBannerForm({ ...bannerForm, display_order: Number(e.target.value) })}
                    className="w-full px-3 py-1.5 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-white text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="flex items-center pt-5">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold">
                    <input
                      type="checkbox"
                      checked={bannerForm.is_active}
                      onChange={(e) => setBannerForm({ ...bannerForm, is_active: e.target.checked })}
                      className="accent-indigo-500 w-4 h-4 cursor-pointer"
                    />
                    <span>Active on Dashboard</span>
                  </label>
                </div>
              </div>

              <div className="sticky bottom-0 z-10 bg-white dark:bg-[#1E293B] pt-3 pb-1 flex items-center justify-end gap-2 border-t dark:border-slate-800 border-slate-200">
                <button
                  type="button"
                  onClick={() => setBannerModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-slate-300 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bannerSaving}
                  className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black shadow-md disabled:opacity-50"
                >
                  {bannerSaving ? 'Saving...' : editingBanner ? 'Update Banner' : 'Create Banner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
