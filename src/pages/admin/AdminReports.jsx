import { useCallback, useEffect, useState } from 'react';
import {
  Activity, Award, BarChart3, FileQuestion, IndianRupee, RefreshCw, TrendingUp, Users
} from 'lucide-react';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import StatusBadge from '../../components/common/StatusBadge';

import { useAuth } from '../../context/AuthContext';

const REPORT_QUERY_KEYS = ['users', 'attempts', 'orders', 'wallets', 'referrals', 'recentAttempts'];
const EMPTY_QUERY_ERRORS = REPORT_QUERY_KEYS.reduce((errors, key) => {
  errors[key] = '';
  return errors;
}, {});

function buildDailyBuckets(days = 14) {
  const buckets = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 86400000);
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
    const label = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' }).format(d);
    buckets.push({ key, label, value: 0 });
  }
  return buckets;
}

function TrendBarChart({ title, subtitle, totalLabel, data = [], accentClass = 'bg-indigo-500', valueFormatter = (v) => v }) {
  const maxVal = Math.max(1, ...data.map((d) => Number(d.value) || 0));
  const hasAnyData = data.some((d) => Number(d.value) > 0);
  return (
    <section className="panel-card p-5 sm:p-6 min-w-0 overflow-hidden flex flex-col justify-between">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <div className="eyebrow">{subtitle}</div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">{title}</h3>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/70 text-slate-800 dark:text-slate-100 shrink-0 tabular-nums">
          <TrendingUp size={13} className="text-indigo-500 dark:text-indigo-400" /> {totalLabel}
        </span>
      </div>

      <div className="relative h-40 pt-5 pb-1 flex flex-col justify-end">
        {/* Subtle horizontal scale gridlines */}
        <div className="pointer-events-none absolute inset-x-0 top-5 bottom-6 flex flex-col justify-between">
          <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800/90 flex justify-end">
            <span className="-mt-3.5 text-[10px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">
              {hasAnyData ? valueFormatter(maxVal) : ''}
            </span>
          </div>
          <div className="border-t border-dashed border-slate-200/60 dark:border-slate-800/60" />
          <div className="border-t border-slate-200 dark:border-slate-800" />
        </div>

        <div className="relative z-10 flex items-end gap-1.5 h-full">
          {data.map((item, idx) => {
            const val = Number(item.value) || 0;
            const pct = Math.round((val / maxVal) * 100);
            const showTick = idx === 0 || idx === data.length - 1 || idx % 3 === 0;
            return (
              <div key={item.key} className="flex-1 flex flex-col items-center justify-end h-full group relative min-w-0">
                <div className="w-full flex-1 flex items-end justify-center pb-0.5">
                  <div
                    className="w-full max-w-[24px] rounded-t-md transition-all duration-300 relative"
                    style={{ height: `${val > 0 ? Math.max(12, pct) : 4}%` }}
                    title={`${item.label}: ${valueFormatter(val)}`}
                  >
                    <div
                      className={`w-full h-full rounded-t-md ${
                        val > 0 ? `${accentClass} shadow-xs` : 'bg-slate-200/70 dark:bg-slate-800/80'
                      } group-hover:opacity-90`}
                    />
                  </div>
                </div>
                <span className={`text-[10px] mt-1.5 truncate w-full text-center tabular-nums ${showTick ? 'text-slate-500 dark:text-slate-400 font-medium' : 'text-transparent select-none'}`}>
                  {item.label.split(' ')[0]}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-2 border-t border-slate-200/70 dark:border-slate-800 pt-2">
        <span>{data[0]?.label || ''}</span>
        <span>Last {data.length} days (IST)</span>
        <span>{data[data.length - 1]?.label || ''}</span>
      </div>
    </section>
  );
}

export default function AdminReports() {
  const { supabase } = useAuth();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [queryErrors, setQueryErrors] = useState(EMPTY_QUERY_ERRORS);

  const [metrics, setMetrics] = useState({
    totalUsers: null,
    totalAttempts: null,
    completedAttempts: null,
    zeroScoreCompleted: 0,
    averageScore: null,
    totalRevenue: null,
    totalCoins: null,
    totalReferrals: null
  });

  const [trendSeries, setTrendSeries] = useState({
    revenue: buildDailyBuckets(14),
    users: buildDailyBuckets(14),
    attempts: buildDailyBuckets(14)
  });

  const [recentAttempts, setRecentAttempts] = useState([]);
  const [attemptFilter, setAttemptFilter] = useState('all'); // 'all' | 'completed' | 'in_progress'
  const [dropoffInsights, setDropoffInsights] = useState({ total: null, byType: [], hotspots: [] });

  const loadReportData = useCallback(async (active = () => true, requestedKeys = REPORT_QUERY_KEYS) => {
    if (!supabase) {
      setQueryErrors((previous) => requestedKeys.reduce((next, key) => ({
        ...next,
        [key]: 'Report data is unavailable.'
      }), previous));
      setLoading(false);
      return;
    }
    setRefreshing(true);

    try {
      const queryFns = {
        users: () => supabase.from('profiles').select('id, created_at', { count: 'exact' }).limit(1000),
        attempts: async () => {
          const res = await supabase.from('test_attempts').select('score, status, time_spent_seconds, state_json, created_at');
          if (res.error) {
            console.warn('test_attempts full select failed, trying basic select fallback:', res.error);
            return await supabase.from('test_attempts').select('score, status, created_at');
          }
          return res;
        },
        orders: () => supabase.from('payment_orders').select('amount, status, created_at'),
        wallets: () => supabase.from('coin_wallets').select('balance'),
        referrals: () => supabase.from('referrals').select('id', { count: 'exact', head: true }),
        recentAttempts: async () => {
          const attRes = await supabase
            .from('test_attempts')
            .select('id, user_id, test_id, score, status, created_at')
            .order('created_at', { ascending: false })
            .limit(15);
          if (attRes.error || !attRes.data?.length) return attRes;
          const userIds = Array.from(new Set(attRes.data.map((a) => a.user_id).filter(Boolean)));
          const testIds = Array.from(new Set(attRes.data.map((a) => a.test_id).filter(Boolean)));
          const [profRes, testsRes] = await Promise.all([
            userIds.length ? supabase.from('profiles').select('id, full_name, email').in('id', userIds) : Promise.resolve({ data: [] }),
            testIds.length ? supabase.from('tests').select('id, title').in('id', testIds) : Promise.resolve({ data: [] })
          ]);
          const profMap = Object.fromEntries((profRes.data || []).map((p) => [p.id, p]));
          const testMap = Object.fromEntries((testsRes.data || []).map((t) => [t.id, t.title]));
          return {
            ...attRes,
            data: attRes.data.map((att) => ({
              ...att,
              user_name: profMap[att.user_id]?.full_name || null,
              user_email: profMap[att.user_id]?.email || null,
              test_title: testMap[att.test_id] || null
            }))
          };
        }
      };
      const results = await Promise.all(requestedKeys.map(async (key) => {
        try {
          const result = await queryFns[key]();
          if (result?.error) {
            console.warn(`AdminReports query error [${key}]:`, result.error);
          }
          return { key, ...result };
        } catch (error) {
          console.warn(`AdminReports query catch [${key}]:`, error);
          return { key, data: null, count: null, error };
        }
      }));

      if (active()) {
        const resultByKey = new Map(results.map((result) => [result.key, result]));
        setQueryErrors((previous) => results.reduce((next, result) => ({
          ...next,
          [result.key]: result.error ? 'Report data is unavailable.' : ''
        }), previous));

        const attemptsResult = resultByKey.get('attempts');
        if (attemptsResult) {
          if (attemptsResult.error) {
            setMetrics((previous) => ({
              ...previous,
              totalAttempts: null,
              completedAttempts: null,
              averageScore: null
            }));
            setDropoffInsights({ total: null, byType: [], hotspots: [] });
          } else {
            const attempts = attemptsResult.data || [];
            const completed = attempts.filter((a) => a.status === 'completed');
            const eventCounts = new Map();
            const hotspotCounts = new Map();
            attempts.forEach((attempt) => {
              const events = Array.isArray(attempt.state_json?.dropoffEvents) ? attempt.state_json.dropoffEvents : [];
              events.forEach((event) => {
                const type = String(event?.type || 'unknown');
                eventCounts.set(type, (eventCounts.get(type) || 0) + 1);
                const hotspot = event?.section || event?.questionId;
                if (hotspot) hotspotCounts.set(String(hotspot), (hotspotCounts.get(String(hotspot)) || 0) + 1);
              });
            });
            const totalScore = completed.reduce((sum, a) => sum + (Number(a.score) || 0), 0);
            const zeroScoreCompleted = completed.filter((a) => (Number(a.score) || 0) <= 0).length;
            setMetrics((previous) => ({
              ...previous,
              totalAttempts: attempts.length,
              completedAttempts: completed.length,
              zeroScoreCompleted,
              averageScore: completed.length > 0 ? Math.round(totalScore / completed.length) : 0
            }));
            const attemptBuckets = buildDailyBuckets(14);
            const attemptBucketMap = Object.fromEntries(attemptBuckets.map((b) => [b.key, b]));
            attempts.forEach((a) => {
              if (!a.created_at) return;
              const k = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(a.created_at));
              if (attemptBucketMap[k]) attemptBucketMap[k].value += 1;
            });
            setTrendSeries((prev) => ({ ...prev, attempts: attemptBuckets }));
            setDropoffInsights({
              total: Array.from(eventCounts.values()).reduce((sum, count) => sum + count, 0),
              byType: Array.from(eventCounts.entries()).sort(([, a], [, b]) => b - a).slice(0, 4),
              hotspots: Array.from(hotspotCounts.entries()).sort(([, a], [, b]) => b - a).slice(0, 5)
            });
          }
        }

        const usersResult = resultByKey.get('users');
        if (usersResult) {
          const userRows = usersResult.data || [];
          const totalUsersCount = usersResult.error ? null : (usersResult.count ?? userRows.length ?? 0);
          setMetrics((previous) => ({ ...previous, totalUsers: totalUsersCount }));
          if (!usersResult.error) {
            const userBuckets = buildDailyBuckets(14);
            const userBucketMap = Object.fromEntries(userBuckets.map((b) => [b.key, b]));
            userRows.forEach((u) => {
              if (!u.created_at) return;
              const k = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(u.created_at));
              if (userBucketMap[k]) userBucketMap[k].value += 1;
            });
            setTrendSeries((prev) => ({ ...prev, users: userBuckets }));
          }
        }
        const ordersResult = resultByKey.get('orders');
        if (ordersResult) {
          const orders = ordersResult.data || [];
          const paidOrders = orders.filter((o) => ['paid', 'success', 'captured'].includes(String(o.status || '').toLowerCase()));
          const revenue = paidOrders.reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
          setMetrics((previous) => ({ ...previous, totalRevenue: ordersResult.error ? null : revenue }));
          if (!ordersResult.error) {
            const revBuckets = buildDailyBuckets(14);
            const revBucketMap = Object.fromEntries(revBuckets.map((b) => [b.key, b]));
            paidOrders.forEach((o) => {
              if (!o.created_at) return;
              const k = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(o.created_at));
              if (revBucketMap[k]) revBucketMap[k].value += Number(o.amount) || 0;
            });
            setTrendSeries((prev) => ({ ...prev, revenue: revBuckets }));
          }
        }
        const walletsResult = resultByKey.get('wallets');
        if (walletsResult) {
          const coins = (walletsResult.data || []).reduce((sum, w) => sum + (Number(w.balance) || 0), 0);
          setMetrics((previous) => ({ ...previous, totalCoins: walletsResult.error ? null : coins }));
        }
        const referralsResult = resultByKey.get('referrals');
        if (referralsResult) {
          setMetrics((previous) => ({ ...previous, totalReferrals: referralsResult.error ? null : (referralsResult.count ?? 0) }));
        }
        const recentAttemptsResult = resultByKey.get('recentAttempts');
        if (recentAttemptsResult) {
          setRecentAttempts(recentAttemptsResult.error ? [] : (recentAttemptsResult.data || []));
        }
      }
    } catch (err) {
      console.warn('Error loading admin reports:', err.message);
      if (active()) {
        setQueryErrors((previous) => requestedKeys.reduce((next, key) => ({
          ...next,
          [key]: err.message || 'Report data could not be loaded.'
        }), previous));
      }
    } finally {
      if (active()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [supabase]);

  useEffect(() => {
    let active = true;
    loadReportData(() => active);
    return () => { active = false; };
  }, [loadReportData]);

  const metricValue = (key, value, formatter = (number) => number.toLocaleString()) => {
    if (queryErrors[key]) return 'Data unavailable';
    if (value === null || value === undefined) return '—';
    return formatter(value);
  };

  const retryButton = (keys) => (
    <button
      type="button"
      className="button button-outline"
      onClick={() => loadReportData(() => true, keys)}
      disabled={refreshing}
      style={{ minHeight: '44px', marginTop: '12px' }}
    >
      <RefreshCw size={14} className={refreshing ? 'spin' : ''} /> Try again
    </button>
  );

  return (
    <div className="admin-reports-page">
      <div className="page-heading admin-page-heading">
        <div>
          <div className="eyebrow">ANALYTICS & PLATFORM HEALTH</div>
          <h1>Platform Reports & Insights</h1>
          <p>Holistic view of student mock attempts, academic engagement, revenue, and referral virality.</p>
        </div>
        <button className="button button-outline" onClick={() => loadReportData()} disabled={refreshing}>
          <RefreshCw size={15} className={refreshing ? 'spin' : ''} /> Refresh
        </button>
      </div>

      {loading ? (
        <LoadingSkeleton variant="dashboard" />
      ) : (
        <>
          <div className="metrics-grid">
            <article className="metric-card">
              <div className="metric-icon blue"><Users size={18} /></div>
              <span className="metric-label">Registered Learners</span>
              <strong>{metricValue('users', metrics.totalUsers)}</strong>
              <span className="metric-foot">Active student accounts</span>
              {queryErrors.users && retryButton(['users'])}
            </article>

            <article className="metric-card">
              <div className="metric-icon blue"><FileQuestion size={18} /></div>
              <span className="metric-label">Mock Tests Attempted</span>
              <strong>{metricValue('attempts', metrics.totalAttempts)}</strong>
              <span className="metric-foot">{queryErrors.attempts ? 'Data unavailable' : `${metrics.completedAttempts ?? '—'} completed attempts`}</span>
              {queryErrors.attempts && retryButton(['attempts'])}
            </article>

            <article className="metric-card">
              <div className="metric-icon green"><IndianRupee size={18} /></div>
              <span className="metric-label">Gross Revenue</span>
              <strong>{metrics.totalRevenue === null || queryErrors.orders ? metricValue('orders', metrics.totalRevenue) : `₹${metrics.totalRevenue.toLocaleString('en-IN')}`}</strong>
              <span className="metric-foot">All-time course & test sales</span>
              {queryErrors.orders && retryButton(['orders'])}
            </article>

            <article className="metric-card">
              <div className="metric-icon violet"><Award size={18} /></div>
              <span className="metric-label">Avg Test Score</span>
              <strong>{metrics.averageScore === null || queryErrors.attempts ? metricValue('attempts', metrics.averageScore) : `${metrics.averageScore}%`}</strong>
              <span className="metric-foot" title="Mean percentage across all completed attempts including 0% / early-submitted tests.">
                {queryErrors.attempts
                  ? 'Data unavailable'
                  : `Mean of ${metrics.completedAttempts ?? 0} completed (${metrics.zeroScoreCompleted || 0} scored 0%)`}
              </span>
              {queryErrors.attempts && retryButton(['attempts'])}
            </article>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
            <TrendBarChart
              title="Revenue Trend"
              subtitle="14-DAY PAID ORDERS"
              totalLabel={`₹${trendSeries.revenue.reduce((s, d) => s + d.value, 0).toLocaleString('en-IN')}`}
              data={trendSeries.revenue}
              accentClass="bg-emerald-500"
              valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`}
            />
            <TrendBarChart
              title="User Growth"
              subtitle="14-DAY SIGNUPS"
              totalLabel={`${trendSeries.users.reduce((s, d) => s + d.value, 0)} users`}
              data={trendSeries.users}
              accentClass="bg-indigo-500"
              valueFormatter={(v) => `${v} signups`}
            />
            <TrendBarChart
              title="Attempt Trend"
              subtitle="14-DAY TEST ATTEMPTS"
              totalLabel={`${trendSeries.attempts.reduce((s, d) => s + d.value, 0)} attempts`}
              data={trendSeries.attempts}
              accentClass="bg-amber-500"
              valueFormatter={(v) => `${v} attempts`}
            />
          </div>

          <div className="admin-equal-two-col-grid">
            <section className="panel-card p-5 sm:p-6 min-w-0 overflow-hidden h-full flex flex-col justify-between">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">ENGAGEMENT RATIOS</div>
                  <h2>Learning & Virality Ratios</h2>
                </div>
                <div className="setting-symbol"><BarChart3 size={18} /></div>
              </div>

              <div className="flex flex-col gap-3.5 mt-4">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800/60">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">Test Completion Rate</span>
                    <strong className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                      {queryErrors.attempts || metrics.totalAttempts === null
                        ? 'Data unavailable'
                        : `${metrics.totalAttempts > 0 ? Math.round((metrics.completedAttempts / metrics.totalAttempts) * 100) : 0}%`}
                    </strong>
                  </div>
                  <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700/60 rounded-full overflow-hidden">
                    <div style={{ width: `${metrics.totalAttempts > 0 ? Math.round((metrics.completedAttempts / metrics.totalAttempts) * 100) : 0}%` }} className="h-full bg-emerald-500 dark:bg-emerald-400 rounded-full transition-colors duration-300" />
                  </div>
                  {queryErrors.attempts && retryButton(['attempts'])}
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800/60">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">Referral Adoption</span>
                    <strong className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                      {queryErrors.users || queryErrors.referrals || metrics.totalUsers === null || metrics.totalReferrals === null
                        ? 'Data unavailable'
                        : `${metrics.totalUsers > 0 ? ((metrics.totalReferrals / metrics.totalUsers) * 100).toFixed(1) : '0.0'}%`}
                    </strong>
                  </div>
                  <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700/60 rounded-full overflow-hidden">
                    <div style={{ width: `${Math.min(100, metrics.totalUsers > 0 && metrics.totalReferrals !== null ? ((metrics.totalReferrals / metrics.totalUsers) * 100) : 0)}%` }} className="h-full bg-amber-500 dark:bg-amber-400 rounded-full transition-colors duration-300" />
                  </div>
                  {(queryErrors.users || queryErrors.referrals) && retryButton(['users', 'referrals'])}
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800/60">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">Zero-Score / Early Submit Share</span>
                    <strong className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                      {queryErrors.attempts || !metrics.completedAttempts
                        ? '0%'
                        : `${Math.round((metrics.zeroScoreCompleted / metrics.completedAttempts) * 100)}%`}
                    </strong>
                  </div>
                  <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700/60 rounded-full overflow-hidden">
                    <div style={{ width: `${metrics.completedAttempts > 0 ? Math.min(100, Math.round((metrics.zeroScoreCompleted / metrics.completedAttempts) * 100)) : 0}%` }} className="h-full bg-rose-500 dark:bg-rose-400 rounded-full transition-colors duration-300" />
                  </div>
                  <small className="text-[11px] text-slate-500 dark:text-slate-400 block mt-1.5">
                    {metrics.completedAttempts ? `${metrics.zeroScoreCompleted} of ${metrics.completedAttempts} completed attempts scored 0%` : 'No completed attempts yet.'}
                  </small>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800/60">
                  <div className="flex justify-between items-center mb-1">
                    <span className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">Total Coins in Ecosystem</span>
                    <strong className="text-xs sm:text-sm font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                      {queryErrors.wallets || metrics.totalCoins === null
                        ? 'Data unavailable'
                        : `${metrics.totalCoins.toLocaleString()} coins`}
                    </strong>
                  </div>
                  <small className="text-[11px] text-slate-500 dark:text-slate-400 block mt-1">
                    Liquid coin reward supply across learner wallets.
                  </small>
                  {queryErrors.wallets && retryButton(['wallets'])}
                </div>
              </div>
            </section>

            <section className="panel-card p-5 sm:p-6 min-w-0 overflow-hidden h-full">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">DROP-OFF SIGNALS</div>
                  <h2>Where learners leave</h2>
                </div>
                <span className="chapter-item-count shrink-0">
                  {queryErrors.attempts || dropoffInsights.total === null ? 'Data unavailable' : `${dropoffInsights.total} events`}
                </span>
              </div>
              {queryErrors.attempts ? (
                <div className="empty-content" role="alert" style={{ padding: '30px', textAlign: 'center' }}>
                  <span>Data unavailable</span>
                  {retryButton(['attempts'])}
                </div>
              ) : dropoffInsights.total === 0 ? (
                <div className="empty-content" style={{ padding: '30px', textAlign: 'center' }}>
                  <Activity size={24} style={{ opacity: 0.4, margin: '0 auto 8px' }} />
                  <span>No pause, tab-switch, or abandonment events recorded yet.</span>
                </div>
              ) : (
                <div className="space-y-4 mt-4 min-w-0">
                  {(dropoffInsights.byType[0] || dropoffInsights.hotspots[0]) && (
                    <div className="feedback flex flex-col gap-1.5 p-3.5 rounded-xl border border-indigo-200 dark:border-indigo-500/25 bg-indigo-50/70 dark:bg-indigo-500/5 text-slate-700 dark:text-slate-300 text-xs my-2 overflow-hidden break-words" role="status">
                      {dropoffInsights.byType[0] && (
                        <div className="break-words leading-relaxed">
                          Most common signal: <strong className="text-slate-900 dark:text-white font-semibold">{dropoffInsights.byType[0][0].replace(/[_-]+/g, ' ')}</strong> ({dropoffInsights.byType[0][1]} events).
                        </div>
                      )}
                      {dropoffInsights.hotspots[0] && (
                        <div className="break-words leading-relaxed">
                          Most affected question or section: <strong className="text-slate-900 dark:text-white font-semibold">{dropoffInsights.hotspots[0][0]}</strong> ({dropoffInsights.hotspots[0][1]} events).
                        </div>
                      )}
                    </div>
                  )}
                  <div className="space-y-2">
                    <strong className="block text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold mb-2">Event types</strong>
                    {dropoffInsights.byType.map(([type, count]) => (
                      <div key={type} className="flex items-center justify-between py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800/60 text-xs">
                        <span className="capitalize text-slate-700 dark:text-slate-300 truncate mr-2 font-medium">{type.replace('_', ' ')}</span>
                        <strong className="px-2.5 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700/80 text-slate-900 dark:text-white font-mono text-xs tabular-nums shrink-0">{count}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-2">
                    <strong className="block text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold mb-2">Question or section hotspots</strong>
                    {dropoffInsights.hotspots.map(([hotspot, count]) => (
                      <div key={hotspot} className="flex items-center justify-between py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800/60 text-xs">
                        <span className="truncate text-slate-700 dark:text-slate-300 mr-2 font-medium" title={hotspot}>{hotspot}</span>
                        <strong className="px-2.5 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700/80 text-slate-900 dark:text-white font-mono text-xs tabular-nums shrink-0">{count}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          <section className="panel-card p-5 sm:p-6 mt-6 min-w-0 overflow-hidden">
            <div className="section-heading flex-wrap gap-3 mb-4">
              <div>
                <div className="eyebrow">ACTIVITY STREAM</div>
                <h2>Recent Test Submissions</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/70" role="tablist" aria-label="Filter submissions by status">
                  {[
                    { id: 'all', label: `All (${recentAttempts.length})` },
                    { id: 'completed', label: `Completed (${recentAttempts.filter((a) => a.status === 'completed').length})` },
                    { id: 'in_progress', label: `In Progress (${recentAttempts.filter((a) => a.status !== 'completed').length})` }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={attemptFilter === tab.id}
                      onClick={() => setAttemptFilter(tab.id)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        attemptFilter === tab.id
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/60'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {(() => {
              const filteredAttempts = attemptFilter === 'all'
                ? recentAttempts
                : attemptFilter === 'completed'
                  ? recentAttempts.filter((a) => a.status === 'completed')
                  : recentAttempts.filter((a) => a.status !== 'completed');

              if (queryErrors.recentAttempts) {
                return (
                  <div className="empty-content" role="alert" style={{ padding: '30px', textAlign: 'center' }}>
                    <span>Data unavailable</span>
                    {retryButton(['recentAttempts'])}
                  </div>
                );
              }
              if (filteredAttempts.length === 0) {
                return (
                  <div className="empty-content" style={{ padding: '30px', textAlign: 'center' }}>
                    <FileQuestion size={24} style={{ opacity: 0.4, margin: '0 auto 8px' }} />
                    <span>{recentAttempts.length === 0 ? 'No test attempts recorded yet.' : 'No submissions match this status filter.'}</span>
                  </div>
                );
              }
              return (
                <div className="data-table-wrap overflow-x-auto">
                  <table className="data-table w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-700/60 text-left text-slate-400 text-xs uppercase tracking-wider">
                        <th className="py-3 px-3">Student</th>
                        <th className="py-3 px-3">Test</th>
                        <th className="py-3 px-3">Status</th>
                        <th className="py-3 px-3">Score</th>
                        <th className="py-3 px-3">Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAttempts.map((att) => {
                        const displayName = att.user_name || (att.user_id ? `User ${att.user_id.slice(0, 8)}…` : 'Guest');
                        return (
                          <tr key={att.id} className="border-b border-slate-200 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
                            <td className="py-3 px-3 text-xs">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-7 h-7 rounded-full bg-indigo-500/15 border border-indigo-500/25 text-indigo-600 dark:text-indigo-300 font-bold text-xs inline-flex items-center justify-center shrink-0">
                                  {displayName.slice(0, 1).toUpperCase()}
                                </span>
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 dark:text-white truncate">
                                    {displayName}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                    {att.user_email || (att.user_id ? att.user_id : '—')}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-xs text-slate-700 dark:text-slate-200 max-w-[260px] truncate" title={att.test_title || att.test_id || ''}>
                              {att.test_title || (att.test_id ? `Test ${att.test_id.slice(0, 8)}…` : '—')}
                            </td>
                            <td className="py-3 px-3">
                              <StatusBadge
                                status={att.status || 'in_progress'}
                                variant={att.status === 'completed' ? 'success' : 'pending'}
                                label={att.status || 'in_progress'}
                              />
                            </td>
                            <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white tabular-nums">
                              {att.score !== null && att.score !== undefined ? `${att.score}%` : '—'}
                            </td>
                            <td className="py-3 px-3 text-slate-500 dark:text-slate-400 text-xs whitespace-nowrap tabular-nums">
                              {att.created_at ? new Date(att.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </section>
        </>
      )}
    </div>
  );
}
