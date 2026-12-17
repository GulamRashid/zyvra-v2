import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, BookOpen, ChevronDown, ChevronRight, Languages,
  LoaderCircle, Printer, RefreshCw
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { normalizeStructuredNote, sanitizeSvgMarkup } from '../../lib/noteSchema';

const CHART_PALETTE = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6'];

function mindmapHasHindi(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.label_hi || node.note_hi) return true;
  return Array.isArray(node.children) && node.children.some(mindmapHasHindi);
}

function noteHasHindiFields(note) {
  if (!note || typeof note !== 'object') return false;
  if (note.title_hi || note.subtitle_hi || note.exam_hi || note.subject_hi || note.chapter_hi) return true;
  return (note.blocks || []).some((b) =>
    Boolean(
      b.text_hi ||
      b.title_hi ||
      b.caption_hi ||
      b.unit_hi ||
      (Array.isArray(b.items_hi) && b.items_hi.some(Boolean)) ||
      (Array.isArray(b.headers_hi) && b.headers_hi.some(Boolean)) ||
      (Array.isArray(b.rows_hi) && b.rows_hi.length > 0) ||
      (Array.isArray(b.labels_hi) && b.labels_hi.some(Boolean)) ||
      (Array.isArray(b.series) && b.series.some((s) => s?.label_hi)) ||
      (b.root && mindmapHasHindi(b.root))
    )
  );
}

function NoteChartRenderer({ block, activeTheme, tokens, showHindi }) {
  const isDark = activeTheme === 'dark';
  const {
    chartType = 'bar',
    title: rawTitle,
    title_hi,
    unit: rawUnit,
    unit_hi,
    labels: rawLabels = [],
    labels_hi = [],
    series = [],
    caption: rawCaption,
    caption_hi
  } = block;
  const title = showHindi && title_hi ? title_hi : rawTitle;
  const unit = showHindi && unit_hi ? unit_hi : rawUnit;
  const caption = showHindi && caption_hi ? caption_hi : rawCaption;
  const labels = rawLabels.map((lbl, idx) => (showHindi && labels_hi[idx] ? labels_hi[idx] : lbl));
  const textColor = isDark ? '#f1f5f9' : activeTheme === 'sepia' ? '#2f2416' : '#0f172a';
  const mutedColor = isDark ? '#cbd5e1' : activeTheme === 'sepia' ? '#5c4a32' : '#475569';
  const gridColor = isDark ? 'rgba(148,163,184,0.22)' : activeTheme === 'sepia' ? 'rgba(92,74,50,0.18)' : 'rgba(15,23,42,0.12)';

  if (chartType === 'pie') {
    const firstSeries = series[0] || { data: [] };
    const values = labels.map((label, idx) => ({
      label,
      value: Math.max(0, Number(firstSeries.data?.[idx] || 0)),
      color: firstSeries.colors?.[idx] || CHART_PALETTE[idx % CHART_PALETTE.length]
    }));
    const total = values.reduce((sum, item) => sum + item.value, 0);

    if (total <= 0) {
      return (
        <div className={`p-4 rounded-2xl border text-xs ${tokens.card}`}>
          {showHindi ? 'पाई चार्ट बनाने के लिए कोई संख्यात्मक डेटा उपलब्ध नहीं है।' : 'No numeric pie chart data to plot.'}
        </div>
      );
    }

    const cx = 90;
    const cy = 90;
    const radius = 72;
    const innerRadius = 36;
    let cumulativeAngle = -Math.PI / 2;

    const slices = values.map((item) => {
      const fraction = item.value / total;
      const angle = fraction * Math.PI * 2;
      const startAngle = cumulativeAngle;
      const endAngle = cumulativeAngle + angle;
      cumulativeAngle = endAngle;

      if (fraction >= 0.9999) {
        return {
          ...item,
          pct: '100%',
          path: null,
          fullCircle: true
        };
      }

      const x1 = cx + radius * Math.cos(startAngle);
      const y1 = cy + radius * Math.sin(startAngle);
      const x2 = cx + radius * Math.cos(endAngle);
      const y2 = cy + radius * Math.sin(endAngle);
      const ix1 = cx + innerRadius * Math.cos(endAngle);
      const iy1 = cy + innerRadius * Math.sin(endAngle);
      const ix2 = cx + innerRadius * Math.cos(startAngle);
      const iy2 = cy + innerRadius * Math.sin(startAngle);
      const largeArc = angle > Math.PI ? 1 : 0;

      const d = [
        `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
        `A ${radius} ${radius} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
        `L ${ix1.toFixed(2)} ${iy1.toFixed(2)}`,
        `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${ix2.toFixed(2)} ${iy2.toFixed(2)}`,
        'Z'
      ].join(' ');

      return {
        ...item,
        pct: `${Math.round(fraction * 100)}%`,
        path: d,
        fullCircle: false
      };
    });

    const shortCenterUnit = unit && unit.length > 10 ? `${unit.slice(0, 9)}…` : unit;

    return (
      <figure className={`zyvra-print-chart zyvra-print-avoid-break rounded-2xl border p-4 space-y-3 ${tokens.card}`}>
        {title && <figcaption className="text-sm font-black break-words">{title}</figcaption>}
        <div className="flex flex-col sm:flex-row items-center gap-4 min-w-0">
          <svg viewBox="0 0 180 180" className="w-36 h-36 sm:w-40 sm:h-40 max-w-full shrink-0" role="img" aria-label={title || 'Pie chart'}>
            {slices.map((s, idx) =>
              s.fullCircle ? (
                <circle key={idx} cx={cx} cy={cy} r={radius} fill={s.color} />
              ) : (
                <path
                  key={idx}
                  d={s.path}
                  fill={s.color}
                  stroke={isDark ? '#0b1120' : activeTheme === 'sepia' ? '#fbf6ea' : '#ffffff'}
                  strokeWidth="1.5"
                />
              )
            )}
            <text x={cx} y={shortCenterUnit ? cy - 1 : cy + 5} textAnchor="middle" fontSize="13" fontWeight="800" fill={textColor}>
              {total}
            </text>
            {shortCenterUnit && (
              <text x={cx} y={cy + 13} textAnchor="middle" fontSize="9.5" fontWeight="600" fill={mutedColor}>
                {shortCenterUnit}
              </text>
            )}
          </svg>
          <div className="w-full min-w-0 space-y-1.5">
            {slices.map((s, idx) => (
              <div key={idx} className="flex items-start justify-between gap-2 text-xs min-w-0">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0 mt-1" style={{ backgroundColor: s.color }} />
                  <span className="font-semibold break-words leading-snug">{s.label}</span>
                </div>
                <span className="font-bold tabular-nums shrink-0 opacity-85 whitespace-nowrap">
                  {s.value}{unit ? ` ${unit}` : ''} ({s.pct})
                </span>
              </div>
            ))}
          </div>
        </div>
        {caption && <p className="text-[11px] opacity-70 break-words">{caption}</p>}
      </figure>
    );
  }

  // Bar & Line Charts
  const allValues = series.flatMap((s) => (s.data || []).map((v) => Number(v) || 0));
  const rawMax = Math.max(1, ...allValues);
  const yMax = Math.ceil(rawMax * 1.15);
  const needsTilt = labels.length > 5 || labels.some((l) => String(l).length > 10);
  const width = 560;
  const height = needsTilt ? 264 : 240;
  const padLeft = Math.max(44, String(yMax).length * 8 + 18);
  const padRight = 20;
  const padTop = 26;
  const padBottom = needsTilt ? 64 : 42;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const count = Math.max(1, labels.length);
  const stepX = plotW / count;

  return (
    <figure className={`zyvra-print-chart zyvra-print-avoid-break rounded-2xl border p-4 space-y-2.5 ${tokens.card}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {title && <figcaption className="text-sm font-black break-words">{title}</figcaption>}
        {unit && <span className={`text-[11px] font-bold ${tokens.muted}`}>{showHindi ? `इकाई: ${unit}` : `Unit: ${unit}`}</span>}
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full max-w-full h-auto block"
          role="img"
          aria-label={title || 'Chart'}
        >
          {/* Horizontal grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
            const y = padTop + plotH * (1 - t);
            const tickVal = Math.round(yMax * t);
            return (
              <g key={i}>
                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke={gridColor} strokeWidth="1" />
                <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill={mutedColor}>
                  {tickVal}
                </text>
              </g>
            );
          })}

          {chartType === 'line' ? (
            <>
              {series.map((s, sIdx) => {
                const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length];
                const pts = labels.map((_, lIdx) => {
                  const val = Math.max(0, Number(s.data?.[lIdx] || 0));
                  const x = padLeft + stepX * lIdx + stepX / 2;
                  const y = padTop + plotH * (1 - val / yMax);
                  return { x, y, val };
                });
                const polyPoints = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
                return (
                  <g key={sIdx}>
                    <polyline fill="none" stroke={color} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" points={polyPoints} />
                    {pts.map((p, pIdx) => (
                      <g key={pIdx}>
                        <circle cx={p.x} cy={p.y} r="4.2" fill={color} stroke={isDark ? '#0f172a' : '#ffffff'} strokeWidth="1.5" />
                        <text x={p.x} y={Math.max(12, p.y - 8)} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={textColor}>
                          {p.val}
                        </text>
                      </g>
                    ))}
                  </g>
                );
              })}
            </>
          ) : (
            <>
              {labels.map((_, lIdx) => {
                const groupWidth = Math.min(stepX * 0.72, 64);
                const barWidth = Math.max(10, (groupWidth - (series.length - 1) * 4) / Math.max(1, series.length));
                const groupStart = padLeft + stepX * lIdx + (stepX - groupWidth) / 2;

                return series.map((s, sIdx) => {
                  const val = Math.max(0, Number(s.data?.[lIdx] || 0));
                  const barH = Math.max(2, (val / yMax) * plotH);
                  const x = groupStart + sIdx * (barWidth + 4);
                  const y = padTop + plotH - barH;
                  const color = s.colors?.[lIdx] || s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length];

                  return (
                    <g key={`${lIdx}-${sIdx}`}>
                      <rect x={x} y={y} width={barWidth} height={barH} rx="4" fill={color} />
                      <text x={x + barWidth / 2} y={Math.max(12, y - 5)} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={textColor}>
                        {val}
                      </text>
                    </g>
                  );
                });
              })}
            </>
          )}

          {/* X Axis labels */}
          {labels.map((label, lIdx) => {
            const x = padLeft + stepX * lIdx + stepX / 2;
            const labelStr = String(label || '');
            const shortLabel = labelStr.length > 16 ? `${labelStr.slice(0, 14)}…` : labelStr;
            if (needsTilt) {
              const labelY = padTop + plotH + 14;
              return (
                <text
                  key={lIdx}
                  x={x}
                  y={labelY}
                  textAnchor="end"
                  fontSize="9.5"
                  fontWeight="600"
                  fill={mutedColor}
                  transform={`rotate(-26 ${x} ${labelY})`}
                >
                  {shortLabel}
                </text>
              );
            }
            return (
              <text key={lIdx} x={x} y={height - 14} textAnchor="middle" fontSize="10" fontWeight="600" fill={mutedColor}>
                {shortLabel}
              </text>
            );
          })}
        </svg>
      </div>

      {series.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
          {series.map((s, idx) => (
            <span key={idx} className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: s.color || CHART_PALETTE[idx % CHART_PALETTE.length] }} />
              <span>{showHindi && s.label_hi ? s.label_hi : s.label}</span>
            </span>
          ))}
        </div>
      )}
      {caption && <p className="text-[11px] opacity-70 break-words">{caption}</p>}
    </figure>
  );
}

const THEME_TOKENS = {
  light: {
    sheet: 'bg-white text-slate-900 border-slate-200',
    divider: 'border-slate-200',
    muted: 'text-slate-600',
    accentText: 'text-indigo-700',
    h3: 'text-indigo-700',
    pillBtn: 'bg-white border-slate-300 text-slate-800 hover:border-indigo-500',
    card: 'bg-white border-slate-200 text-slate-900',
    softBox: 'bg-slate-50 border-slate-200 text-slate-900',
    tableHeader: 'bg-indigo-50 text-slate-900 border-slate-200',
    tableRowBorder: 'border-slate-200',
    tableAltRow: 'bg-slate-50/90',
    calloutDefault: 'bg-indigo-50 border-indigo-600 text-slate-900',
    calloutTip: 'bg-emerald-50 border-emerald-600 text-slate-900',
    calloutWarning: 'bg-amber-50 border-amber-600 text-slate-900',
    collapseBtn: 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100',
    branchBadgeCount: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    svgFrame: 'bg-white border-slate-200 text-slate-900',
    svgCaption: 'text-slate-600'
  },
  dark: {
    sheet: 'bg-[#0b1120] text-slate-100 border-slate-800',
    divider: 'border-slate-800',
    muted: 'text-slate-300',
    accentText: 'text-indigo-300',
    h3: 'text-indigo-300',
    pillBtn: 'bg-slate-800 border-slate-700 text-slate-100 hover:border-indigo-400',
    card: 'bg-[#111c33] border-slate-700/80 text-slate-100',
    softBox: 'bg-[#111c33] border-slate-700/80 text-slate-100',
    tableHeader: 'bg-indigo-950/80 text-slate-100 border-slate-700',
    tableRowBorder: 'border-slate-800',
    tableAltRow: 'bg-slate-800/45',
    calloutDefault: 'bg-indigo-950/60 border-indigo-400 text-slate-100',
    calloutTip: 'bg-emerald-950/55 border-emerald-400 text-slate-100',
    calloutWarning: 'bg-amber-950/55 border-amber-400 text-slate-100',
    collapseBtn: 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700',
    branchBadgeCount: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40',
    svgFrame: 'bg-white border-slate-700 text-slate-900',
    svgCaption: 'text-slate-600'
  },
  sepia: {
    sheet: 'bg-[#f6edd9] text-[#2f2416] border-[#decba8]',
    divider: 'border-[#decba8]',
    muted: 'text-[#5c4a32]',
    accentText: 'text-[#4338ca]',
    h3: 'text-[#3730a3]',
    pillBtn: 'bg-[#fbf6ea] border-[#d5c29d] text-[#2f2416] hover:border-[#4338ca]',
    card: 'bg-[#fbf6ea] border-[#dfd0b3] text-[#2f2416]',
    softBox: 'bg-[#f2e8d2] border-[#dfd0b3] text-[#2f2416]',
    tableHeader: 'bg-[#ede0c4] text-[#2f2416] border-[#d8c49e]',
    tableRowBorder: 'border-[#e4d5b7]',
    tableAltRow: 'bg-[#f2e8d2]/75',
    calloutDefault: 'bg-[#ede5d2] border-[#4f46e5] text-[#2f2416]',
    calloutTip: 'bg-[#e6efe2] border-[#059669] text-[#2f2416]',
    calloutWarning: 'bg-[#f5e7ca] border-[#d97706] text-[#2f2416]',
    collapseBtn: 'bg-[#fbf6ea] border-[#d5c29d] text-[#3b2f1e] hover:bg-[#ede0c4]',
    branchBadgeCount: 'bg-[#e8dec6] text-[#3730a3] border-[#d5c29d]',
    svgFrame: 'bg-white border-[#dfd0b3] text-slate-900',
    svgCaption: 'text-slate-600'
  }
};

const BRANCH_ACCENTS_BY_THEME = {
  light: [
    { badge: 'bg-indigo-100 text-indigo-800 border-indigo-300', card: 'border-indigo-200 bg-indigo-50/70 text-slate-900', line: 'border-indigo-400/70', dot: 'bg-indigo-600' },
    { badge: 'bg-emerald-100 text-emerald-800 border-emerald-300', card: 'border-emerald-200 bg-emerald-50/70 text-slate-900', line: 'border-emerald-400/70', dot: 'bg-emerald-600' },
    { badge: 'bg-amber-100 text-amber-900 border-amber-300', card: 'border-amber-200 bg-amber-50/70 text-slate-900', line: 'border-amber-500/60', dot: 'bg-amber-600' },
    { badge: 'bg-rose-100 text-rose-800 border-rose-300', card: 'border-rose-200 bg-rose-50/70 text-slate-900', line: 'border-rose-400/70', dot: 'bg-rose-600' },
    { badge: 'bg-sky-100 text-sky-800 border-sky-300', card: 'border-sky-200 bg-sky-50/70 text-slate-900', line: 'border-sky-400/70', dot: 'bg-sky-600' },
    { badge: 'bg-violet-100 text-violet-800 border-violet-300', card: 'border-violet-200 bg-violet-50/70 text-slate-900', line: 'border-violet-400/70', dot: 'bg-violet-600' }
  ],
  dark: [
    { badge: 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40', card: 'border-indigo-500/35 bg-indigo-950/45 text-slate-100', line: 'border-indigo-400/60', dot: 'bg-indigo-400' },
    { badge: 'bg-emerald-500/25 text-emerald-200 border-emerald-400/40', card: 'border-emerald-500/35 bg-emerald-950/40 text-slate-100', line: 'border-emerald-400/60', dot: 'bg-emerald-400' },
    { badge: 'bg-amber-500/25 text-amber-200 border-amber-400/40', card: 'border-amber-500/35 bg-amber-950/40 text-slate-100', line: 'border-amber-400/60', dot: 'bg-amber-400' },
    { badge: 'bg-rose-500/25 text-rose-200 border-rose-400/40', card: 'border-rose-500/35 bg-rose-950/40 text-slate-100', line: 'border-rose-400/60', dot: 'bg-rose-400' },
    { badge: 'bg-sky-500/25 text-sky-200 border-sky-400/40', card: 'border-sky-500/35 bg-sky-950/40 text-slate-100', line: 'border-sky-400/60', dot: 'bg-sky-400' },
    { badge: 'bg-violet-500/25 text-violet-200 border-violet-400/40', card: 'border-violet-500/35 bg-violet-950/40 text-slate-100', line: 'border-violet-400/60', dot: 'bg-violet-400' }
  ],
  sepia: [
    { badge: 'bg-[#e6dec9] text-[#3730a3] border-[#c8bc9d]', card: 'border-[#d6c5a3] bg-[#f4ebd4] text-[#2f2416]', line: 'border-[#6366f1]/60', dot: 'bg-[#4f46e5]' },
    { badge: 'bg-[#dce8d5] text-[#065f46] border-[#b7cca9]', card: 'border-[#c6d6be] bg-[#eef3e6] text-[#2f2416]', line: 'border-[#059669]/60', dot: 'bg-[#059669]' },
    { badge: 'bg-[#f1e1bf] text-[#92400e] border-[#d6bd8a]', card: 'border-[#dfc99e] bg-[#f7edd6] text-[#2f2416]', line: 'border-[#d97706]/60', dot: 'bg-[#b45309]' },
    { badge: 'bg-[#eed9d5] text-[#9f1239] border-[#d8b4ad]', card: 'border-[#e0c4be] bg-[#f6e8e4] text-[#2f2416]', line: 'border-[#e11d48]/55', dot: 'bg-[#be123c]' },
    { badge: 'bg-[#d9e7ec] text-[#075985] border-[#b3ccd6]', card: 'border-[#bfd4dc] bg-[#eaf1f4] text-[#2f2416]', line: 'border-[#0284c7]/60', dot: 'bg-[#0369a1]' },
    { badge: 'bg-[#e6ddf0] text-[#5b21b6] border-[#c7b6dc]', card: 'border-[#d3c6e2] bg-[#f0eaf7] text-[#2f2416]', line: 'border-[#7c3aed]/55', dot: 'bg-[#6d28d9]' }
  ]
};

function MindmapNestedPoints({ nodes, showHindi, accent }) {
  if (!Array.isArray(nodes) || nodes.length === 0) return null;
  return (
    <ul className={`zyvra-mindmap-children border-l-2 ${accent.line} pl-3 ml-2 space-y-1.5 min-w-0`}>
      {nodes.map((child, idx) => {
        const label = showHindi && child.label_hi ? child.label_hi : child.label;
        const note = showHindi && child.note_hi ? child.note_hi : child.note;
        const hasSub = Array.isArray(child.children) && child.children.length > 0;
        return (
          <li key={idx} className="min-w-0 space-y-1">
            <div className="flex items-start gap-2 min-w-0 text-xs sm:text-[13px] leading-snug">
              <span className={`mt-1.5 w-1.5 h-1.5 rounded-full ${accent.dot} shrink-0`} />
              <div className="min-w-0 flex-1 break-words">
                <span className="font-medium">{label}</span>
                {note && <span className="block text-[11px] opacity-80 mt-0.5 break-words">{note}</span>}
              </div>
            </div>
            {hasSub && (
              <div className="pl-2 pt-0.5">
                <MindmapNestedPoints nodes={child.children} showHindi={showHindi} accent={accent} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function MindmapBranchCard({ branch, index, showHindi, activeTheme, tokens }) {
  const [expanded, setExpanded] = useState(true);
  const palette = BRANCH_ACCENTS_BY_THEME[activeTheme] || BRANCH_ACCENTS_BY_THEME.light;
  const accent = palette[index % palette.length];
  const hasChildren = Array.isArray(branch.children) && branch.children.length > 0;
  const label = showHindi && branch.label_hi ? branch.label_hi : branch.label;
  const branchNote = showHindi && branch.note_hi ? branch.note_hi : branch.note;
  const indexLabel = String(index + 1).padStart(2, '0');

  return (
    <div
      className={`zyvra-mindmap-branch-card zyvra-print-avoid-break rounded-2xl border p-3.5 space-y-2.5 min-w-0 ${accent.card}`}
    >
      <div className="flex items-start justify-between gap-2 min-w-0">
        <div className="flex items-start gap-2.5 min-w-0">
          <span
            className={`px-2 py-0.5 rounded-lg border text-[10px] font-black tabular-nums shrink-0 mt-0.5 ${accent.badge}`}
          >
            {indexLabel}
          </span>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-black leading-snug break-words">{label}</div>
            {branchNote && (
              <div className="text-[11px] opacity-80 mt-0.5 leading-snug break-words">{branchNote}</div>
            )}
          </div>
        </div>

        {hasChildren && (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className={`no-print w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${tokens.collapseBtn}`}
            aria-label={expanded ? `Collapse ${label}` : `Expand ${label}`}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        )}
      </div>

      {hasChildren && (
        <div className={`zyvra-mindmap-children ${expanded ? 'block' : 'hidden print:block'}`}>
          <MindmapNestedPoints nodes={branch.children} showHindi={showHindi} accent={accent} />
        </div>
      )}
    </div>
  );
}

function MindmapTree({ root, showHindi, activeTheme, tokens }) {
  if (!root) return null;
  const rootLabel = showHindi && root.label_hi ? root.label_hi : root.label;
  const rootNote = showHindi && root.note_hi ? root.note_hi : root.note;
  const branches = Array.isArray(root.children) ? root.children : [];

  return (
    <div className="space-y-3 min-w-0">
      {/* Root Hub Node */}
      <div className="zyvra-print-avoid-break flex flex-col items-center text-center">
        <div className="zyvra-mindmap-root-card max-w-full px-4 py-2.5 rounded-2xl bg-indigo-600 text-white border border-indigo-500 shadow-sm min-w-0">
          <div className="text-sm sm:text-base font-black leading-snug break-words text-white">{rootLabel}</div>
          {rootNote && (
            <div className="text-[11px] text-indigo-100 mt-0.5 break-words">{rootNote}</div>
          )}
        </div>
        {branches.length > 0 && (
          <div className="w-0.5 h-3.5 bg-indigo-400/70" aria-hidden="true" />
        )}
      </div>

      {/* Branches Grid */}
      {branches.length > 0 && (
        <div
          className={`zyvra-mindmap-grid grid gap-3 min-w-0 ${
            branches.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
          }`}
        >
          {branches.map((branch, idx) => (
            <MindmapBranchCard
              key={idx}
              branch={branch}
              index={idx}
              showHindi={showHindi}
              activeTheme={activeTheme}
              tokens={tokens}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function BookNoteReader({
  resource,
  url,
  chapterId,
  readingTheme = 'light',
  zoom = 100,
  onPrintRequest
}) {
  const { language: appLanguage } = useThemeLanguage();
  const [note, setNote] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showHindi, setShowHindi] = useState(appLanguage === 'hi');

  const resolveInitialShowHindi = useCallback(
    (normalized) => {
      if (normalized.language === 'hi') return true;
      if (appLanguage === 'hi' && noteHasHindiFields(normalized)) return true;
      return false;
    },
    [appLanguage]
  );

  const fetchNote = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (resource?.inlineNote) {
        const { note: normalized } = normalizeStructuredNote(resource.inlineNote, resource.title);
        setNote(normalized);
        setShowHindi(resolveInitialShowHindi(normalized));
        return;
      }

      const directCandidate = url || resource?.raw_url || resource?.file_url;
      if (directCandidate && /^https?:|^blob:/i.test(directCandidate)) {
        try {
          const resp = await fetch(directCandidate);
          if (resp.ok) {
            const text = await resp.text();
            const { note: normalized } = normalizeStructuredNote(text, resource?.title);
            setNote(normalized);
            setShowHindi(resolveInitialShowHindi(normalized));
            return;
          }
        } catch {
          // Fall through to server-side authenticated GitHub reader if repo is private or CORS blocks direct URL
        }
      }

      if (resource?.id && resource.id !== 'preview-draft') {
        let accessToken = null;
        if (supabase) {
          const { data: sessionData } = await supabase.auth.getSession();
          accessToken = sessionData?.session?.access_token || null;
        }
        const headers = { 'Content-Type': 'application/json' };
        if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

        const apiResp = await fetch('/api/notes-github', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            route: 'notes-github',
            action: 'read',
            resourceId: resource.id,
            path: resource.github_path || ''
          })
        });
        const apiData = await apiResp.json().catch(() => ({}));
        if (!apiResp.ok || !apiData?.note) {
          throw new Error(apiData?.error || 'Unable to load structured chapter note.');
        }
        const { note: normalized } = normalizeStructuredNote(apiData.note, resource?.title);
        setNote(normalized);
        setShowHindi(resolveInitialShowHindi(normalized));
        return;
      }

      throw new Error('Structured note source is unavailable.');
    } catch (err) {
      setError(err?.message || 'Unable to load note content.');
    } finally {
      setLoading(false);
    }
  }, [resource, url, resolveInitialShowHindi]);

  useEffect(() => {
    void fetchNote();
  }, [fetchNote]);

  const handlePrint = useCallback(() => {
    if (typeof onPrintRequest === 'function') {
      onPrintRequest();
      return;
    }
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    document.body.classList.add('zyvra-printing-note');
    const cleanup = () => document.body.classList.remove('zyvra-printing-note');
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    window.setTimeout(cleanup, 1800);
  }, [onPrintRequest]);

  const hasHindiContent = useMemo(() => noteHasHindiFields(note), [note]);

  useEffect(() => {
    if (!note) return;
    if (appLanguage === 'hi' && hasHindiContent) {
      setShowHindi(true);
    }
  }, [appLanguage, note, hasHindiContent]);

  const activeTheme = readingTheme === 'dark' || readingTheme === 'sepia' ? readingTheme : 'light';
  const tokens = THEME_TOKENS[activeTheme];
  const themeClasses = tokens.sheet;

  const baseFontPx = Math.round(16 * Math.max(0.8, Math.min(1.5, Number(zoom || 100) / 100)));

  if (loading) {
    return (
      <div className={`w-full h-full flex flex-col items-center justify-center p-8 text-center ${themeClasses}`}>
        <LoaderCircle size={28} className="animate-spin text-indigo-500 mb-3" />
        <p className="text-sm font-bold">Opening Interactive Book Reader…</p>
        <p className="text-xs opacity-70 mt-1">{resource?.title || 'Study Notes'}</p>
      </div>
    );
  }

  if (error || !note) {
    return (
      <div className={`w-full h-full flex flex-col items-center justify-center p-8 text-center ${themeClasses}`}>
        <AlertCircle size={32} className="text-rose-500 mb-3" />
        <p className="text-sm font-bold max-w-md">{error || 'Unable to display note.'}</p>
        <button
          type="button"
          onClick={() => void fetchNote()}
          className="mt-4 px-4 py-2 min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
        >
          <RefreshCw size={14} />
          <span>Retry Loading</span>
        </button>
      </div>
    );
  }

  const resolvedChapterId = chapterId || resource?.chapter_id || note?.chapter_id || '';
  const websiteUrl = 'https://www.zyvra.me';
  const chapterTestUrl = resolvedChapterId
    ? `https://www.zyvra.me/chapter/${resolvedChapterId}`
    : 'https://www.zyvra.me/tests';

  return (
    <div className={`zyvra-print-sheet w-full min-h-full select-text ${themeClasses}`}>
      {/* Branded Print Diagonal Watermark (Print Only, repeats on every page) */}
      <div className="zyvra-print-only zyvra-print-watermark" aria-hidden="true">
        <div className="zyvra-watermark-grid">
          {Array.from({ length: 6 }).map((_, i) => (
            <span key={i}>ZYVRA · www.zyvra.me</span>
          ))}
        </div>
      </div>

      <table className="zyvra-print-layout-table">
        {/* Repeating Top Header on Every Printed Page */}
        <thead>
          <tr>
            <td>
              <div className="zyvra-print-only zyvra-print-brand-header">
                <div className="flex items-center gap-2.5">
                  <img src="/logo-192.png" alt="Zyvra" className="w-8 h-8 rounded-lg object-contain" />
                  <div>
                    <div className="text-xs font-black tracking-wide text-slate-950">ZYVRA · {showHindi && note.subject_hi ? note.subject_hi : note.subject || 'NCERT'}</div>
                    <div className="text-[10.5px] font-semibold text-slate-600">
                      {[
                        showHindi && note.exam_hi ? note.exam_hi : note.exam,
                        showHindi && note.chapter_hi ? note.chapter_hi : note.chapter,
                        showHindi && note.title_hi ? note.title_hi : note.title
                      ].filter(Boolean).join(' · ') || (showHindi ? 'आधिकारिक परीक्षा अध्ययन नोट्स' : 'Official Exam Study Notes')}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <a
                    href={websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-extrabold text-indigo-700 underline"
                  >
                    Zyvra.me
                  </a>
                  <div className="text-[9.5px] text-slate-500">
                    {showHindi ? 'आधिकारिक अध्ययन नोट्स' : 'Official Study Notes'}
                  </div>
                </div>
              </div>
            </td>
          </tr>
        </thead>

        <tbody>
          <tr>
            <td>
              <article
                className="zyvra-print-article max-w-3xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6 relative z-10"
                style={{ fontSize: `${baseFontPx}px`, lineHeight: 1.72 }}
              >
        {/* Book Cover / Intro Header */}
        <div className={`pb-5 border-b ${tokens.divider} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className={`inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest ${tokens.accentText}`}>
              <BookOpen size={13} />
              <span>
                {[
                  showHindi && note.exam_hi ? note.exam_hi : note.exam,
                  showHindi && note.subject_hi ? note.subject_hi : note.subject
                ].filter(Boolean).join(' • ') || (showHindi ? 'Zyvra अध्ययन पुस्तक' : 'Zyvra Study Book')}
              </span>
            </div>

            <div className="no-print flex items-center gap-2">
              {hasHindiContent && (
                <button
                  type="button"
                  onClick={() => setShowHindi((prev) => !prev)}
                  className={`px-3 py-1.5 min-h-[38px] rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${tokens.pillBtn}`}
                >
                  <Languages size={13} className={tokens.accentText} />
                  <span>{showHindi ? 'EN / HI: हिंदी' : 'EN / HI: English'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handlePrint}
                className="px-3.5 py-1.5 min-h-[38px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <Printer size={13} />
                <span>{showHindi ? 'प्रिंट / PDF सहेजें' : 'Print / Save PDF'}</span>
              </button>
            </div>
          </div>

          <h1 className="text-2xl sm:text-3xl font-black tracking-tight leading-snug">
            {showHindi && note.title_hi ? note.title_hi : note.title}
          </h1>
          {(note.subtitle || note.subtitle_hi) && (
            <p className={`text-sm sm:text-base leading-relaxed ${tokens.muted}`}>
              {showHindi && note.subtitle_hi ? note.subtitle_hi : note.subtitle}
            </p>
          )}
        </div>

        {/* Sequential Book Content Blocks */}
        <div className="space-y-5 sm:space-y-6">
          {note.blocks.map((block, index) => {
            if (block.type === 'heading') {
              const headingText = showHindi && block.text_hi ? block.text_hi : block.text;
              if (block.level === 1) {
                return (
                  <h2
                    key={index}
                    className={`text-xl sm:text-2xl font-black pt-3 pb-2 border-b ${tokens.divider} tracking-tight`}
                  >
                    {headingText}
                  </h2>
                );
              }
              if (block.level === 3) {
                return (
                  <h4 key={index} className={`text-base sm:text-lg font-extrabold ${tokens.h3} pt-1`}>
                    {headingText}
                  </h4>
                );
              }
              return (
                <h3 key={index} className="text-lg sm:text-xl font-black pt-2 tracking-tight">
                  {headingText}
                </h3>
              );
            }

            if (block.type === 'paragraph') {
              const pText = showHindi && block.text_hi ? block.text_hi : block.text;
              const isCallout = block.tone && block.tone !== 'default';
              if (isCallout) {
                const toneStyle =
                  block.tone === 'warning'
                    ? tokens.calloutWarning
                    : block.tone === 'tip'
                      ? tokens.calloutTip
                      : tokens.calloutDefault;
                return (
                  <div
                    key={index}
                    className={`zyvra-print-avoid-break rounded-2xl border-l-4 p-4 sm:p-5 text-[0.96em] leading-relaxed font-medium ${toneStyle}`}
                  >
                    {pText}
                  </div>
                );
              }
              return (
                <p key={index} className="leading-relaxed">
                  {pText}
                </p>
              );
            }

            if (block.type === 'bullets') {
              const listTitle = showHindi && block.title_hi ? block.title_hi : block.title;
              const ListTag = block.ordered ? 'ol' : 'ul';

              return (
                <div
                  key={index}
                  className={`zyvra-print-flow-block rounded-2xl border p-4 sm:p-5 space-y-2.5 ${tokens.softBox}`}
                >
                  {listTitle && <strong className="zyvra-print-keep-with-next block text-sm sm:text-base font-black">{listTitle}</strong>}
                  <ListTag
                    className={`space-y-2 text-[0.95em] ${
                      block.ordered ? 'list-decimal pl-5' : 'list-disc pl-5 marker:text-indigo-500'
                    }`}
                  >
                    {block.items.map((item, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {showHindi && block.items_hi?.[idx] ? block.items_hi[idx] : item}
                      </li>
                    ))}
                  </ListTag>
                </div>
              );
            }

            if (block.type === 'table') {
              const tableTitle = showHindi && block.title_hi ? block.title_hi : block.title;
              const tableCaption = showHindi && block.caption_hi ? block.caption_hi : block.caption;
              const headers =
                showHindi && Array.isArray(block.headers_hi) && block.headers_hi.length > 0
                  ? block.headers.map((h, i) => block.headers_hi[i] || h)
                  : block.headers;
              const rows =
                showHindi && Array.isArray(block.rows_hi) && block.rows_hi.length > 0
                  ? block.rows.map((r, rIdx) => {
                      const hiRow = block.rows_hi[rIdx];
                      return Array.isArray(hiRow) ? r.map((cell, cIdx) => hiRow[cIdx] || cell) : r;
                    })
                  : block.rows;

              return (
                <div
                  key={index}
                  className={`zyvra-print-flow-block rounded-2xl border overflow-hidden ${tokens.card}`}
                >
                  {tableTitle && (
                    <div className={`zyvra-print-keep-with-next px-4 py-2.5 border-b font-black text-sm ${tokens.divider}`}>
                      {tableTitle}
                    </div>
                  )}
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      {headers?.length > 0 && (
                        <thead>
                          <tr className={`border-b ${tokens.tableHeader}`}>
                            {headers.map((head, hIdx) => (
                              <th key={hIdx} className="px-3.5 py-2.5 font-black whitespace-nowrap">
                                {head}
                              </th>
                            ))}
                          </tr>
                        </thead>
                      )}
                      <tbody>
                        {rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={`border-b last:border-b-0 ${tokens.tableRowBorder} ${
                              rIdx % 2 === 1 ? tokens.tableAltRow : ''
                            }`}
                          >
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-3.5 py-2.5 align-top leading-snug">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {tableCaption && (
                    <div className={`px-4 py-2 text-[11px] border-t ${tokens.divider} ${tokens.muted}`}>
                      {tableCaption}
                    </div>
                  )}
                </div>
              );
            }

            if (block.type === 'chart') {
              return (
                <NoteChartRenderer
                  key={index}
                  block={block}
                  activeTheme={activeTheme}
                  tokens={tokens}
                  showHindi={showHindi}
                />
              );
            }

            if (block.type === 'mindmap') {
              const mapTitle = showHindi && block.title_hi ? block.title_hi : block.title;
              const branchCount = Array.isArray(block.root?.children) ? block.root.children.length : 0;
              return (
                <div
                  key={index}
                  className={`rounded-2xl border p-4 space-y-3 ${tokens.card}`}
                >
                  {(mapTitle || branchCount > 0) && (
                    <div className={`zyvra-print-keep-with-next flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${tokens.divider}`}>
                      {mapTitle ? (
                        <h4 className="text-sm font-black break-words">{mapTitle}</h4>
                      ) : (
                        <span className={`text-xs font-black uppercase tracking-wider ${tokens.accentText}`}>
                          {showHindi ? 'माइंडमैप' : 'Concept Map'}
                        </span>
                      )}
                      {branchCount > 0 && (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${tokens.branchBadgeCount}`}>
                          {branchCount} {showHindi ? 'शाखाएँ' : branchCount === 1 ? 'Branch' : 'Branches'}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="w-full min-w-0 pt-0.5">
                    <MindmapTree root={block.root} showHindi={showHindi} activeTheme={activeTheme} tokens={tokens} />
                  </div>
                </div>
              );
            }

            if (block.type === 'svg') {
              const rawSvg = showHindi && block.svg_hi ? block.svg_hi : block.svg;
              const safeSvg = sanitizeSvgMarkup(rawSvg);
              if (!safeSvg) return null;
              const svgTitle = showHindi && block.title_hi ? block.title_hi : block.title;
              const svgCaption = showHindi && block.caption_hi ? block.caption_hi : block.caption;
              return (
                <figure
                  key={index}
                  className={`zyvra-print-avoid-break rounded-2xl border p-3.5 sm:p-4 space-y-2 ${tokens.svgFrame}`}
                >
                  {svgTitle && <figcaption className="text-sm font-black text-slate-900">{svgTitle}</figcaption>}
                  <div
                    className="w-full overflow-x-auto flex justify-center"
                    dangerouslySetInnerHTML={{ __html: safeSvg }}
                  />
                  {svgCaption && <p className={`text-[11px] text-center ${tokens.svgCaption}`}>{svgCaption}</p>}
                </figure>
              );
            }

              return null;
            })}
          </div>

          {/* End-of-Notes Call-To-Action (Print Only) */}
          <div className="zyvra-print-only zyvra-print-cta-card">
            <div className="text-sm font-black text-indigo-900">
              {showHindi
                ? 'नोट्स पढ़ लिए? अब अपनी तैयारी जाँचें!'
                : 'Finished Reading? Now Test Your Mastery!'}
            </div>
            <p className="text-xs text-slate-700 mt-1 leading-relaxed">
              {showHindi
                ? `${note.title_hi || note.title} के 10-प्रश्नों वाले टेस्टबुक-स्टाइल मिनी-टेस्ट लगाएँ — सबमिट के बाद 4-स्तरीय व्याख्या व AI Guru सहायता अनलॉक होती है।`
                : `Attempt the 10-Q Testbook-style Mini-Tests for ${note.title} — unlock 4-tier bilingual solutions, rank & AI Guru doubt-solving after submission.`}
            </p>
            <div className="mt-2.5">
              <a
                href={chapterTestUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-extrabold no-underline"
              >
                {showHindi ? 'अध्याय का मिनी-टेस्ट शुरू करें →' : 'Start Chapter Mini-Test →'}
              </a>
            </div>
          </div>
        </article>
      </td>
    </tr>
  </tbody>

  {/* Repeating Bottom Footer on Every Printed Page */}
  <tfoot>
    <tr>
      <td>
        <div className="zyvra-print-only zyvra-print-brand-footer">
          <a
            href={websiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate-600 font-semibold no-underline"
          >
            {showHindi ? 'ZYVRA आधिकारिक पुनरीक्षण नोट्स' : 'ZYVRA Official Revision Notes'}
          </a>
          <a
            href={chapterTestUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-bold text-indigo-700 underline"
          >
            {showHindi ? 'इस अध्याय का मिनी-टेस्ट लगाएँ →' : 'Attempt Chapter Mini-Test →'}
          </a>
        </div>
      </td>
    </tr>
  </tfoot>
</table>
</div>
  );
}
