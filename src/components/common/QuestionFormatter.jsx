import React from 'react';
import MathRenderer from './MathRenderer';
import {
  formatQuestionPreview,
  getLocalizedText,
  normalizeQuestionTokens,
  parseMatchingQuestion,
  parseStatementQuestion,
  stripEmbeddedOptions
} from '../../lib/question-parser';

export {
  formatQuestionPreview,
  getLocalizedText,
  normalizeQuestionTokens,
  parseMatchingQuestion,
  parseStatementQuestion,
  stripEmbeddedOptions
};

/**
 * QuestionFormatter:
 * - Smart Parser & Table Renderer for Inline Matching Questions (2-column bordered table)
 * - Clean Vertical Indented List for Statement Questions with bold badges and gap: 8px
 * - Preserves line breaks and renders LaTeX formulas via MathRenderer
 */
export default function QuestionFormatter({ text, language, className = '', variant = 'question' }) {
  if (!text) return null;
  const rawInput = normalizeQuestionTokens(
    stripEmbeddedOptions(typeof text === 'string' ? text : String(text || ''))
  );
  const isHindiText = language === 'hi' || /[\u0900-\u097F]/.test(rawInput);
  const textLeading = isHindiText ? 'leading-[1.75]' : 'leading-relaxed';
  // Ensure inline trailing questions after list items always start on a new line
  const rawText = rawInput.replace(
    /([^\n\s])\s+((?:How many of the above|Which of the statements|Which of the above|Select the correct|Choose the correct|Find the correct|उपरोक्त में से|उपर्युक्त में से|नीचे दिए गए)[^\n]*)/gi,
    '$1\n\n$2'
  );

  // 1. Column-Matching check (Multi-line or Inline single-paragraph)
  const matchingData = parseMatchingQuestion(rawText);
  if (matchingData && (matchingData.col1Items.length > 0 || matchingData.col2Items.length > 0)) {
    const maxRows = Math.max(matchingData.col1Items.length, matchingData.col2Items.length);
    const rows = Array.from({ length: maxRows }, (_, i) => ({
      left: matchingData.col1Items[i] || '',
      right: matchingData.col2Items[i] || ''
    }));
    const len1 = rows.reduce((sum, r) => sum + r.left.length, 0) / Math.max(1, rows.length);
    const len2 = rows.reduce((sum, r) => sum + r.right.length, 0) / Math.max(1, rows.length);
    const totalLen = Math.max(1, len1 + len2);
    const col1Pct = Math.min(68, Math.max(32, Math.round((len1 / totalLen) * 100)));
    const col2Pct = 100 - col1Pct;

    return (
      <div lang={language} className={`question-formatted-container text-slate-900 dark:text-slate-100 ${className}`.trim()}>
        {matchingData.preamble && (
          <div className={`question-preamble font-bold text-[15px] sm:text-base text-slate-900 dark:text-slate-100 mb-2.5 ${textLeading}`}>
            <MathRenderer>{matchingData.preamble}</MathRenderer>
          </div>
        )}

        <div className="matching-table-card w-full my-2.5 border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50/80 dark:bg-slate-900/80 overflow-hidden">
          <div
            className="grid bg-slate-200/70 dark:bg-slate-800 border-b border-slate-300 dark:border-slate-700 font-bold text-[14px] sm:text-[15px] text-slate-900 dark:text-slate-100"
            style={{ gridTemplateColumns: `${col1Pct}% ${col2Pct}%` }}
          >
            <div className="px-2.5 py-1.5 align-top border-r border-slate-300 dark:border-slate-700">
              <MathRenderer>{matchingData.col1Title}</MathRenderer>
            </div>
            <div className="px-2.5 py-1.5 align-top">
              <MathRenderer>{matchingData.col2Title}</MathRenderer>
            </div>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {rows.map((row, idx) => (
              <div
                key={idx}
                className="grid text-[14px] sm:text-[15px] text-slate-900 dark:text-slate-100 hover:bg-slate-100/60 dark:hover:bg-slate-800/40 transition-colors"
                style={{ gridTemplateColumns: `${col1Pct}% ${col2Pct}%` }}
              >
                <div className={`px-2.5 py-2 align-top font-medium border-r border-slate-200 dark:border-slate-800 ${textLeading} text-slate-900 dark:text-slate-100 break-words`}>
                  <MathRenderer>{row.left}</MathRenderer>
                </div>
                <div className={`px-2.5 py-2 align-top font-medium ${textLeading} text-slate-900 dark:text-slate-100 break-words`}>
                  <MathRenderer>{row.right}</MathRenderer>
                </div>
              </div>
            ))}
          </div>
        </div>

        {matchingData.postamble && (
          <div className={`question-postamble font-semibold text-[15px] sm:text-base text-slate-900 dark:text-slate-100 mt-2.5 whitespace-pre-line ${textLeading}`}>
            <MathRenderer>{matchingData.postamble}</MathRenderer>
          </div>
        )}
      </div>
    );
  }

  // 2. Statement-based question parsing (Inline or Multi-line) — skip mid-sentence splitting in explanation prose
  const statementData = variant === 'explanation' ? null : parseStatementQuestion(rawText);
  if (statementData && statementData.statements.length > 0) {
    return (
      <div lang={language} className={`question-formatted-container text-slate-900 dark:text-slate-100 ${className}`.trim()}>
        {statementData.preamble && (
          <div className={`question-preamble font-bold text-[15px] sm:text-base text-slate-900 dark:text-slate-100 mb-2.5 whitespace-pre-line ${textLeading}`}>
            <MathRenderer>{statementData.preamble}</MathRenderer>
          </div>
        )}

        <div className="statement-list flex flex-col gap-2.5 my-2.5 pl-0.5 sm:pl-1">
          {statementData.statements.map((stmt, idx) => (
            <div key={idx} className="statement-line-item flex items-start gap-2.5">
              <span className="statement-badge inline-flex items-center justify-center font-bold text-xs sm:text-sm px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-950 dark:text-amber-300 border border-amber-400/30 flex-shrink-0 mt-0.5">
                {stmt.badge}
              </span>
              <span className={`statement-content text-slate-900 dark:text-slate-100 text-[15px] sm:text-base font-medium ${textLeading}`}>
                <MathRenderer>{stmt.text}</MathRenderer>
              </span>
            </div>
          ))}
        </div>

        {statementData.postamble && (
          <div className={`question-postamble font-semibold text-[15px] sm:text-base text-slate-900 dark:text-slate-100 mt-2.5 whitespace-pre-line ${textLeading}`}>
            <MathRenderer>{statementData.postamble}</MathRenderer>
          </div>
        )}
      </div>
    );
  }

  // 3. Standard multi-line fallback question formatting
  const lines = rawText.split('\n');

  return (
    <div lang={language} className={`question-formatted-container text-slate-900 dark:text-slate-100 text-[15px] sm:text-base whitespace-pre-line ${textLeading} ${className}`.trim()}>
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-2" />;
        }

        const match = trimmed.match(/^((?:\([0-9ivxlcdmIVXLCDM]+\)|[0-9]{1,2}\.|\([A-Za-z]\))) +(\S.*)$/);
        if (match) {
          const badge = match[1].trim();
          const statementContent = match[2].trim();
          return (
            <div key={idx} className="statement-line-item flex items-start gap-2.5 my-1.5 pl-0.5 sm:pl-1">
              <span className="statement-badge inline-flex items-center justify-center font-bold text-xs sm:text-sm px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-950 dark:text-amber-300 border border-amber-400/30 flex-shrink-0 mt-0.5">
                {badge}
              </span>
              <span className={`statement-content text-slate-900 dark:text-slate-100 text-[15px] sm:text-base font-medium ${textLeading}`}>
                <MathRenderer>{statementContent}</MathRenderer>
              </span>
            </div>
          );
        }

        return (
          <div key={idx} className={`my-1.5 ${textLeading} text-slate-900 dark:text-slate-100`}>
            <MathRenderer>{line}</MathRenderer>
          </div>
        );
      })}
    </div>
  );
}

