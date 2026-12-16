import React from 'react';
import MathRenderer from '../../common/MathRenderer';

const SCALE_PRESETS = {
  normal: {
    body: 'text-[15px] sm:text-[16px] leading-[1.72]',
    h1: 'text-[17px] sm:text-[18.5px] leading-[1.45]',
    h3: 'text-[15.5px] sm:text-[16.5px] leading-[1.5]',
    code: 'text-[13.5px]',
    num: 'text-[14px] min-w-[24px] mt-[2px]',
    dot: 'mt-[11px]'
  },
  large: {
    body: 'text-[17px] sm:text-[18px] leading-[1.75]',
    h1: 'text-[19px] sm:text-[20.5px] leading-[1.45]',
    h3: 'text-[17.5px] sm:text-[18.5px] leading-[1.5]',
    code: 'text-[15px]',
    num: 'text-[16px] min-w-[26px] mt-[2px]',
    dot: 'mt-[12px]'
  },
  xl: {
    body: 'text-[19px] sm:text-[20px] leading-[1.78]',
    h1: 'text-[21px] sm:text-[22px] leading-[1.45]',
    h3: 'text-[19.5px] sm:text-[20.5px] leading-[1.5]',
    code: 'text-[16.5px]',
    num: 'text-[17.5px] min-w-[28px] mt-[2px]',
    dot: 'mt-[13px]'
  }
};

// Parse inline formatting: **bold**, *italic*, `code`, and $math$
function renderInlineContent(text, lineIdx = 0, codeClass = 'text-[13.5px]') {
  if (!text) return null;

  const tokenRegex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\*\*[^*]+?\*\*|`[^`]+?`|\*[^*]+?\*)/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, pIdx) => {
    if (!part) return null;

    if (part.startsWith('$') && part.endsWith('$')) {
      return <MathRenderer key={`m-${lineIdx}-${pIdx}`} content={part} />;
    }

    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      const boldText = part.slice(2, -2);
      return (
        <strong key={`b-${lineIdx}-${pIdx}`} className="font-bold text-slate-950 dark:text-white">
          <MathRenderer content={boldText} />
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={`c-${lineIdx}-${pIdx}`}
          className={`px-1.5 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-amber-700 dark:text-amber-300 font-mono ${codeClass} border border-slate-300/50 dark:border-slate-700/60`}
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
      return (
        <em key={`i-${lineIdx}-${pIdx}`} className="italic text-slate-700 dark:text-slate-300">
          <MathRenderer content={part.slice(1, -1)} />
        </em>
      );
    }

    return <MathRenderer key={`t-${lineIdx}-${pIdx}`} content={part} />;
  });
}

export default function AiMessageRenderer({ content, textScale = 'normal', className = '' }) {
  if (!content) return null;

  const preset = SCALE_PRESETS[textScale] || SCALE_PRESETS.normal;
  const raw = String(content || '');
  const lines = raw.split('\n');

  const elements = [];
  let currentList = null;

  const flushList = () => {
    if (!currentList) return;
    if (currentList.type === 'bullet') {
      elements.push(
        <ul key={`ul-${elements.length}`} className="my-2.5 space-y-2.5 pl-0.5">
          {currentList.items.map((it, idx) => (
            <li key={idx} className={`flex items-start gap-2.5 ${preset.body} text-slate-800 dark:text-slate-100`}>
              <span className={`w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 ${preset.dot}`} />
              <span className="flex-1 min-w-0 break-words">{renderInlineContent(it, idx, preset.code)}</span>
            </li>
          ))}
        </ul>
      );
    } else if (currentList.type === 'number') {
      elements.push(
        <ol key={`ol-${elements.length}`} className="my-2.5 space-y-2.5 pl-0.5">
          {currentList.items.map((it, idx) => (
            <li key={idx} className={`flex items-start gap-2.5 ${preset.body} text-slate-800 dark:text-slate-100`}>
              <span className={`font-extrabold text-amber-600 dark:text-amber-400 shrink-0 tabular-nums ${preset.num}`}>
                {it.num}.
              </span>
              <span className="flex-1 min-w-0 break-words">{renderInlineContent(it.text, idx, preset.code)}</span>
            </li>
          ))}
        </ol>
      );
    }
    currentList = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      flushList();
      continue;
    }

    const headerMatch = trimmed.match(/^(#{1,4}) +(\S.*)$/);
    if (headerMatch) {
      flushList();
      const level = headerMatch[1].length;
      const text = headerMatch[2];
      elements.push(
        <div
          key={`h-${i}`}
          className={`font-extrabold tracking-tight ${
            level <= 2
              ? `${preset.h1} text-slate-950 dark:text-white mt-3.5 mb-2 border-b border-amber-500/20 pb-1.5`
              : `${preset.h3} mt-3 mb-1.5 text-amber-700 dark:text-amber-300`
          }`}
        >
          {renderInlineContent(text, i, preset.code)}
        </div>
      );
      continue;
    }

    const bulletMatch = trimmed.match(/^[*•-] +(\S.*)$/);
    if (bulletMatch) {
      if (!currentList || currentList.type !== 'bullet') {
        flushList();
        currentList = { type: 'bullet', items: [] };
      }
      currentList.items.push(bulletMatch[1]);
      continue;
    }

    const numberMatch = trimmed.match(/^(\d+)[.)] +(\S.*)$/);
    if (numberMatch) {
      if (!currentList || currentList.type !== 'number') {
        flushList();
        currentList = { type: 'number', items: [] };
      }
      currentList.items.push({ num: numberMatch[1], text: numberMatch[2] });
      continue;
    }

    flushList();
    elements.push(
      <p key={`p-${i}`} className={`${preset.body} my-1.5 text-slate-800 dark:text-slate-100 break-words`}>
        {renderInlineContent(trimmed, i, preset.code)}
      </p>
    );
  }

  flushList();

  return <div className={`space-y-2 ${className}`.trim()}>{elements}</div>;
}
