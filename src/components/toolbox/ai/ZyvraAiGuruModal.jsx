import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Coins,
  Copy,
  CornerDownLeft,
  Flame,
  Globe,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Type,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import AiMessageRenderer from './AiMessageRenderer';
import { useAuth } from '../../../context/AuthContext';
import { useThemeLanguage } from '../../../context/ThemeLanguageContext';
import {
  DEFAULT_AI_CONFIG,
  checkAiPermission,
  getAiConfig,
  incrementDailyAiUsage,
  streamZyvraAiGuru
} from '../../../lib/gemini';
import { playRealisticSpeech, stopSpeech } from '../../../lib/hybridVoicePlayer';
import useModalBack from '../../../hooks/useModalBack';

const TEXT_SCALE_KEY = 'zyvra_ai_guru_text_scale';
const TEXT_SCALES = ['normal', 'large', 'xl'];

const TEXT_SCALE_META = {
  normal: { label: 'Aa', titleHi: 'सामान्य टेक्स्ट (15px) — बड़ा करने के लिए टैप करें', titleEn: 'Normal size (15px) — tap to enlarge' },
  large: { label: 'Aa+', titleHi: 'बड़ा टेक्स्ट (17px) — और बड़ा करने के लिए टैप करें', titleEn: 'Large size (17px) — tap for XL' },
  xl: { label: 'Aa++', titleHi: 'अतिरिक्त बड़ा टेक्स्ट (19px) — सामान्य करने के लिए टैप करें', titleEn: 'Extra large size (19px) — tap to reset' }
};

const USER_BUBBLE_SIZE = {
  normal: 'text-[15px] sm:text-[15.5px] leading-[1.6]',
  large: 'text-[17px] sm:text-[17.5px] leading-[1.65]',
  xl: 'text-[19px] sm:text-[19.5px] leading-[1.7]'
};

function readInitialTextScale() {
  if (typeof window === 'undefined') return 'normal';
  try {
    const saved = window.localStorage.getItem(TEXT_SCALE_KEY);
    return TEXT_SCALES.includes(saved) ? saved : 'normal';
  } catch {
    return 'normal';
  }
}

export default function ZyvraAiGuruModal({
  isOpen,
  onClose,
  initialPrompt = '',
  initialContext = '',
  examTitle = '',
  autoSend = false,
  requestKey = '',
  questionPreview = ''
}) {
  // Enforce GEMINI.md Live Exam Integrity: AI Guru must remain strictly inaccessible during live quizzes (but accessible on /quiz/result/...).
  const isLiveExamRoute = typeof window !== 'undefined' && /^\/quiz\/(?!result(?:\/|$))/i.test(window.location.pathname);
  const modalActive = Boolean(isOpen && !isLiveExamRoute);
  useModalBack(modalActive, onClose, 'ai-guru');

  const { user, coinBalance, supabase, refreshAccount } = useAuth();
  const { language } = useThemeLanguage();
  const [config, setConfig] = useState(DEFAULT_AI_CONFIG);
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastFailedPayload, setLastFailedPayload] = useState(null);
  const [quotaState, setQuotaState] = useState({ allowed: true, isFree: true, freeLeft: 3, coinsNeeded: 0 });
  const [copiedIndex, setCopiedIndex] = useState(null);
  const [speakingIndex, setSpeakingIndex] = useState(null);
  const [contextExpanded, setContextExpanded] = useState(false);
  const [textScale, setTextScale] = useState(readInitialTextScale);

  const [voices, setVoices] = useState([]);
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [voiceLang, setVoiceLang] = useState(() => (language === 'hi' ? 'hi-IN' : 'en-IN'));
  const recognitionRef = useRef(null);

  const baseTextRef = useRef('');
  const chatScrollRef = useRef(null);
  const inputRef = useRef(null);
  const lastDispatchedKeyRef = useRef('');
  const sendInFlightRef = useRef(false);

  const isHi = language === 'hi';

  useEffect(() => {
    setVoiceLang(language === 'hi' ? 'hi-IN' : 'en-IN');
  }, [language]);

  const cycleTextScale = () => {
    setTextScale((prev) => {
      const idx = TEXT_SCALES.indexOf(prev);
      const next = TEXT_SCALES[(idx + 1) % TEXT_SCALES.length];
      try {
        window.localStorage.setItem(TEXT_SCALE_KEY, next);
      } catch { /* ignore */ }
      return next;
    });
  };

  // Load OS voices for Speech Synthesis fallback
  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return undefined;
    const loadVoices = () => {
      try {
        const v = window.speechSynthesis.getVoices();
        if (v && v.length > 0) setVoices(v);
      } catch { /* ignore */ }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      if (window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  // Load AI tutor config on mount
  useEffect(() => {
    let active = true;
    getAiConfig(supabase).then((cfg) => {
      if (active && cfg) setConfig(cfg);
    }).catch(() => {});
    return () => { active = false; };
  }, [supabase]);

  // Refresh authoritative server quota
  const refreshQuota = useCallback(async () => {
    const localQuota = checkAiPermission(user?.id || 'guest', coinBalance || 0, config, false);
    setQuotaState(localQuota);
    if (!supabase || !user?.id || !isOpen) return;
    try {
      const { data: sq, error: sqErr } = await supabase.rpc('get_ai_guru_quota');
      if (!sqErr && sq && typeof sq === 'object') {
        const isFree = Boolean(sq.is_free);
        const freeLeft = Math.max(0, Number(sq.free_left) || 0);
        const coinsNeeded = Math.max(0, Number(sq.coins_needed) || 0);
        const reason = sq.reason || '';
        setQuotaState({
          ...localQuota,
          allowed: Boolean(sq.allowed),
          isFree,
          freeLeft,
          coinsNeeded,
          reason,
          messageEn: reason === 'ai_disabled'
            ? 'Zyvra AI Guru is temporarily undergoing maintenance.'
            : reason === 'insufficient_coins'
              ? `Daily free limit reached (${sq.free_limit || 3} queries). Need ${coinsNeeded} Zyvra Coins per query.`
              : '',
          messageHi: reason === 'ai_disabled'
            ? 'Zyvra AI Guru अस्थायी रूप से रखरखाव में है।'
            : reason === 'insufficient_coins'
              ? `दैनिक मुफ़्त सीमा (${sq.free_limit || 3} प्रश्न) समाप्त। प्रति प्रश्न ${coinsNeeded} Zyvra Coins चाहिए।`
              : ''
        });
      }
    } catch { /* retain local fallback if offline */ }
  }, [user?.id, coinBalance, config, supabase, isOpen]);

  useEffect(() => {
    void refreshQuota();
  }, [refreshQuota]);

  // Initialize Speech Recognition safely
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SpeechRecognition) {
        setSpeechSupported(true);
        const recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = voiceLang;

        recognition.onresult = (event) => {
          let finalTranscript = '';
          let interimTranscript = '';
          for (let i = 0; i < event.results.length; i++) {
            const result = event.results[i];
            if (result.isFinal) finalTranscript += result[0].transcript;
            else interimTranscript += result[0].transcript;
          }
          const currentSessionSpeech = (finalTranscript + (interimTranscript ? ' ' + interimTranscript : '')).trim();
          const base = baseTextRef.current.trim();
          setInputText(base ? `${base} ${currentSessionSpeech}` : currentSessionSpeech);
        };

        recognition.onerror = (e) => {
          console.warn('Speech recognition warning:', e.error);
          if (e.error !== 'no-speech') setIsListening(false);
        };

        recognition.onend = () => setIsListening(false);
        recognitionRef.current = recognition;

        return () => {
          try { recognition.abort(); } catch { /* ignore */ }
          recognition.onresult = null;
          recognition.onerror = null;
          recognition.onend = null;
          if (recognitionRef.current === recognition) recognitionRef.current = null;
          setIsListening(false);
        };
      }
    }
    return undefined;
  }, [voiceLang]);

  const toggleListening = () => {
    if (!speechSupported || !recognitionRef.current) return;
    if (isListening) {
      try { recognitionRef.current.stop(); } catch { /* ignore */ }
      setIsListening(false);
    } else {
      try {
        baseTextRef.current = inputText;
        recognitionRef.current.lang = voiceLang;
        recognitionRef.current.start();
        setIsListening(true);
      } catch (err) {
        console.warn('Could not start speech recognition:', err);
        setIsListening(false);
      }
    }
  };

  // Auto-resize textarea smoothly without overflow jank
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 120)}px`;
  }, [inputText, modalActive]);

  // Auto-scroll when messages arrive
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, loading, errorMsg]);

  const handleClose = useCallback(() => {
    if (isListening && recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { /* ignore */ }
      setIsListening(false);
    }
    stopSpeaking();
    onClose();
  }, [isListening, onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose]);

  const stopSpeaking = () => {
    stopSpeech();
    setSpeakingIndex(null);
  };

  useEffect(() => {
    if (!modalActive) {
      stopSpeech();
      setSpeakingIndex(null);
    }
  }, [modalActive]);

  // Send message cleanly with optional overrides and retry support
  const handleSend = useCallback(async (overridePrompt = null, options = {}) => {
    const textToSend = String(overridePrompt ?? inputText).trim();
    if (!textToSend || loading || sendInFlightRef.current) return;

    if (isListening && recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { /* ignore */ }
      setIsListening(false);
    }
    stopSpeaking();

    setErrorMsg('');
    setLastFailedPayload(null);

    if (!user?.id) {
      setErrorMsg(isHi ? 'Zyvra AI Guru का उपयोग करने के लिए कृपया साइन इन करें।' : 'Please sign in to use Zyvra AI Guru.');
      return;
    }

    const quota = quotaState || checkAiPermission(user.id, coinBalance || 0, config, false);
    if (!quota.allowed) {
      setErrorMsg(isHi ? (quota.messageHi || quota.messageEn) : (quota.messageEn || quota.messageHi));
      return;
    }

    sendInFlightRef.current = true;
    const baseMessages = Array.isArray(options.baseMessages) ? options.baseMessages : messages;
    const userMessage = { role: 'user', text: textToSend, timestamp: Date.now() };
    const streamingAiMessage = { role: 'model', text: '', isStreaming: true, timestamp: Date.now() };
    const nextMessages = [...baseMessages, userMessage, streamingAiMessage];

    setMessages(nextMessages);
    if (!overridePrompt) {
      setInputText('');
      baseTextRef.current = '';
    }
    setLoading(true);

    try {
      const { data: sessionData } = supabase ? await supabase.auth.getSession() : { data: null };
      const accessToken = sessionData?.session?.access_token || '';
      const response = await streamZyvraAiGuru({
        prompt: textToSend,
        context: initialContext,
        preferredLanguage: voiceLang.startsWith('hi') ? 'hi' : 'en',
        conversationHistory: baseMessages,
        accessToken,
        onChunk: (accumulated) => {
          setLoading(false);
          setMessages((prev) => {
            if (!prev.length) return prev;
            const updated = [...prev];
            const lastIdx = updated.length - 1;
            if (updated[lastIdx].role === 'model') {
              updated[lastIdx] = {
                ...updated[lastIdx],
                text: accumulated,
                isStreaming: true
              };
            }
            return updated;
          });
        },
        config
      });

      incrementDailyAiUsage(user?.id || 'guest');
      if (response?.quota?.coins_deducted > 0 && refreshAccount) {
        refreshAccount();
      }

      setMessages((prev) => {
        if (!prev.length) return prev;
        const updated = [...prev];
        const lastIdx = updated.length - 1;
        if (updated[lastIdx].role === 'model') {
          updated[lastIdx] = {
            ...updated[lastIdx],
            text: response.text,
            model: response.modelUsed,
            isStreaming: false
          };
        }
        return updated;
      });

      void refreshQuota();
    } catch (err) {
      console.error('AI Guru Query Failed:', err);
      setMessages((prev) => {
        if (!prev.length) return prev;
        const last = prev[prev.length - 1];
        if (last.role === 'model' && !last.text) {
          return prev.slice(0, -1);
        }
        return prev;
      });
      setLastFailedPayload({ prompt: textToSend, baseMessages });
      setErrorMsg(
        err?.message ||
        (isHi
          ? 'Zyvra AI से कनेक्ट नहीं हो सका। कृपया पुनः प्रयास करें।'
          : 'Could not connect to Zyvra AI. Please try again.')
      );
    } finally {
      sendInFlightRef.current = false;
      setLoading(false);
    }
  }, [coinBalance, config, initialContext, inputText, isHi, isListening, loading, messages, quotaState, refreshAccount, refreshQuota, supabase, user?.id, voiceLang]);

  // Handle initialPrompt / auto-explain seamlessly when modal opens or question switches
  useEffect(() => {
    if (!modalActive) return;

    const effectiveKey = requestKey || (initialContext || initialPrompt ? `${initialContext.slice(0, 80)}::${initialPrompt}` : '__open__');
    const shouldAutoDispatch = Boolean(autoSend || (initialContext && initialPrompt));

    if (effectiveKey !== lastDispatchedKeyRef.current) {
      lastDispatchedKeyRef.current = effectiveKey;
      setErrorMsg('');
      setLastFailedPayload(null);
      setContextExpanded(false);

      if (initialPrompt && shouldAutoDispatch) {
        setMessages([]);
        setInputText('');
        void handleSend(initialPrompt, { baseMessages: [] });
        return;
      }

      if (initialPrompt) {
        setInputText(initialPrompt);
        setTimeout(() => inputRef.current?.focus(), 120);
      } else if (messages.length === 0) {
        setTimeout(() => inputRef.current?.focus(), 120);
      }
    }
  }, [modalActive, requestKey, initialPrompt, initialContext, autoSend, handleSend, messages.length]);

  const handleCopy = (text, idx) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedIndex(idx);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const handleSpeak = (text, idx) => {
    if (speakingIndex === idx) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    setSpeakingIndex(idx);
    void playRealisticSpeech(text, {
      lang: voiceLang.startsWith('hi') ? 'hi' : 'en',
      voices,
      onStart: () => setSpeakingIndex(idx),
      onEnd: () => setSpeakingIndex(null),
      onError: () => setSpeakingIndex(null)
    });
  };

  if (!modalActive) return null;

  const quickPrompts = [
    {
      labelHi: 'शॉर्टकट ट्रिक बताएं',
      labelEn: 'Shortcut Trick',
      prompt: isHi
        ? 'इस विषय या प्रश्न को परीक्षा में सबसे तेज़ हल करने की आसान शॉर्टकट ट्रिक बताएं।'
        : 'Give a fast exam shortcut trick to solve this type of question quickly.'
    },
    {
      labelHi: 'स्टेप-बाय-स्टेप कॉन्सेप्ट',
      labelEn: 'Step-by-Step Concept',
      prompt: isHi
        ? 'कृपया इसका मूल कॉन्सेप्ट सरल भाषा में स्टेप-बाय-स्टेप समझाएं।'
        : 'Please explain the foundational concept clearly step-by-step.'
    },
    {
      labelHi: 'सामान्य गलतियाँ (Pitfalls)',
      labelEn: 'Common Mistakes',
      prompt: isHi
        ? 'छात्र ऐसे प्रश्नों में अक्सर कौन-सी सामान्य गलतियाँ करते हैं और उनसे कैसे बचें?'
        : 'What common mistakes do aspirants make in such questions and how to avoid them?'
    }
  ];

  const followUpPrompts = [
    {
      labelHi: 'शॉर्टकट ट्रिक',
      labelEn: 'Shortcut Trick',
      prompt: isHi
        ? 'इसे परीक्षा में 10 सेकंड में हल करने या याद रखने की आसान ट्रिक बताएं।'
        : 'Share a quick memory tip or 10-second exam shortcut for this.'
    },
    {
      labelHi: '1 उदाहरण दें',
      labelEn: 'Give 1 Example',
      prompt: isHi
        ? 'इसी कॉन्सेप्ट पर आधारित एक परीक्षा-स्तरीय उदाहरण हल करके समझाएं।'
        : 'Give one solved exam-level example based on this exact concept.'
    }
  ];

  const derivedPreview = questionPreview || (() => {
    if (!initialContext) return '';
    const match = initialContext.match(/Question:\s*([^\n]+)/i);
    return match ? match[1].trim() : initialContext.split('\n')[0];
  })();

  const hasModelReply = messages.some((m) => m.role === 'model' && !m.isStreaming && m.text);
  const scaleMeta = TEXT_SCALE_META[textScale] || TEXT_SCALE_META.normal;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/65 backdrop-blur-md overscroll-contain animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-guru-title"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-2xl h-[94dvh] sm:h-[88vh] max-h-[840px] flex flex-col rounded-t-3xl sm:rounded-3xl overflow-hidden dark:bg-[#0F172A] bg-white border-t sm:border dark:border-slate-800 border-slate-200 shadow-2xl relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Topbar Header */}
        <header className="px-3.5 sm:px-5 py-3 flex items-center justify-between gap-2 border-b dark:border-slate-800 border-slate-200/80 dark:bg-[#0B1120]/95 bg-slate-50/90 backdrop-blur-md shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500 shadow-xs shrink-0">
              <Sparkles size={19} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h2 id="ai-guru-title" className="text-[15.5px] sm:text-[17px] font-extrabold dark:text-white text-slate-900 tracking-tight whitespace-nowrap">
                  Zyvra AI Guru
                </h2>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold dark:bg-slate-800 bg-white border dark:border-slate-700 border-slate-200 text-slate-700 dark:text-slate-200 tabular-nums shrink-0">
                  {quotaState.isFree ? (
                    <>
                      <Flame size={11} className="text-orange-500 shrink-0" />
                      <span>{quotaState.freeLeft} {isHi ? 'मुफ़्त' : 'free'}</span>
                    </>
                  ) : (
                    <>
                      <Coins size={11} className="text-amber-500 shrink-0" />
                      <span>{quotaState.coinsNeeded} {isHi ? 'कॉइन' : 'coins'}</span>
                    </>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11.5px] sm:text-[12px] text-slate-500 dark:text-slate-400 font-medium min-w-0">
                <span className="sm:hidden inline-flex items-center gap-0.5 font-bold text-orange-600 dark:text-orange-400 shrink-0">
                  {quotaState.isFree ? `${quotaState.freeLeft} ${isHi ? 'मुफ़्त' : 'free'}` : `${quotaState.coinsNeeded}c`} •
                </span>
                <span className="truncate">
                  {examTitle || (isHi ? 'परीक्षा मेंटर' : 'Exam Doubt Mentor')}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* Reader Font Size Control (Aa -> Aa+ -> Aa++) */}
            <button
              type="button"
              onClick={cycleTextScale}
              className="min-w-[44px] min-h-[44px] px-2 sm:px-2.5 rounded-xl text-[12.5px] sm:text-[13px] font-extrabold dark:bg-slate-800 bg-white hover:bg-slate-100 dark:hover:bg-slate-700 border dark:border-slate-700 border-slate-200 text-slate-700 dark:text-slate-200 transition-colors flex items-center justify-center gap-1"
              title={isHi ? scaleMeta.titleHi : scaleMeta.titleEn}
              aria-label={isHi ? scaleMeta.titleHi : scaleMeta.titleEn}
            >
              <Type size={13} className="text-amber-500 shrink-0" />
              <span>{scaleMeta.label}</span>
            </button>

            {/* Language Switcher for Voice & Answer */}
            <button
              type="button"
              onClick={() => {
                setVoiceLang((prev) => (prev === 'hi-IN' ? 'en-IN' : 'hi-IN'));
                stopSpeaking();
              }}
              className="min-h-[44px] px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-bold dark:bg-slate-800 bg-white hover:bg-slate-100 dark:hover:bg-slate-700 border dark:border-slate-700 border-slate-200 text-slate-700 dark:text-slate-200 transition-colors flex items-center gap-1"
              title={voiceLang === 'hi-IN' ? 'Switch to English' : 'हिंदी पर स्विच करें'}
            >
              <Globe size={13} className="text-indigo-500 dark:text-indigo-400 shrink-0" />
              <span>{voiceLang === 'hi-IN' ? 'हिन्दी' : 'EN'}</span>
            </button>

            {/* Close Button */}
            <button
              type="button"
              onClick={handleClose}
              className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>
        </header>

        {/* Collapsible Reference Question Context Banner (keeps context out of cramped input!) */}
        {initialContext && (
          <div className="px-4 sm:px-5 py-2 border-b dark:border-slate-800/80 border-slate-200/70 dark:bg-slate-900/60 bg-indigo-50/50 shrink-0">
            <button
              type="button"
              onClick={() => setContextExpanded((prev) => !prev)}
              className="w-full min-h-[44px] flex items-center justify-between gap-2 text-left"
              aria-expanded={contextExpanded}
            >
              <div className="flex items-center gap-2 min-w-0">
                <BookOpen size={15} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div className="min-w-0">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 block">
                    {isHi ? 'संदर्भ प्रश्न' : 'Reference Question'}
                  </span>
                  <span className="text-[13.5px] font-semibold text-slate-800 dark:text-slate-200 truncate block">
                    {derivedPreview}
                  </span>
                </div>
              </div>
              <span className="text-slate-500 dark:text-slate-400 shrink-0 p-1">
                {contextExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
              </span>
            </button>
            {contextExpanded && (
              <pre className="mt-2 mb-1 p-3 rounded-xl dark:bg-[#0B1120] bg-white border dark:border-slate-800 border-slate-200 text-[13.5px] leading-relaxed font-sans whitespace-pre-wrap text-slate-700 dark:text-slate-200 max-h-44 overflow-y-auto">
                {initialContext}
              </pre>
            )}
          </div>
        )}

        {/* Scrollable Message Stream with Comfortable Reading Width & Typography */}
        <div
          ref={chatScrollRef}
          className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5 custom-scrollbar"
        >
          {messages.length === 0 && !loading && (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-6">
              <div className="w-13 h-13 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500 mb-4">
                <Sparkles size={26} />
              </div>
              <h3 className="text-[18px] sm:text-[20px] font-extrabold dark:text-white text-slate-900 tracking-tight">
                {isHi ? 'नमस्ते! मैं Zyvra AI Guru हूँ' : 'Namaste! I am Zyvra AI Guru'}
              </h3>
              <p className="text-[14px] sm:text-[15px] text-slate-600 dark:text-slate-300 mt-2 max-w-sm leading-relaxed">
                {isHi
                  ? 'अपनी परीक्षा का कोई भी कठिन सवाल, गणितीय ट्रिक, रीजनिंग या सामान्य ज्ञान का डाउट पूछें।'
                  : 'Ask any exam doubt, formula shortcut, reasoning trick, or conceptual question.'}
              </p>

              {/* Accessible Suggestion Pills (>= 48px touch height, >= 14px text) */}
              <div className="mt-6 flex flex-col gap-2.5 w-full">
                {quickPrompts.map((qp, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => handleSend(qp.prompt)}
                    className="w-full min-h-[48px] px-4 py-3 rounded-2xl text-left text-[14px] sm:text-[15px] font-bold dark:bg-slate-900/80 bg-slate-50 border dark:border-slate-800 border-slate-200 hover:border-amber-500/60 dark:hover:border-amber-500/50 text-slate-800 dark:text-slate-100 transition-colors flex items-center justify-between gap-3 group active:scale-[0.99]"
                  >
                    <span>{isHi ? qp.labelHi : qp.labelEn}</span>
                    <CornerDownLeft size={16} className="text-slate-400 group-hover:text-amber-500 transition-colors shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg, idx) => (
            <div
              key={idx}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} animate-in fade-in duration-150`}
            >
              {msg.role === 'user' ? (
                <div
                  className={`max-w-[90%] sm:max-w-[85%] rounded-2xl rounded-tr-sm px-4 py-3 font-medium dark:bg-indigo-600/25 bg-indigo-50 border dark:border-indigo-500/40 border-indigo-200 text-slate-900 dark:text-indigo-50 shadow-2xs ${USER_BUBBLE_SIZE[textScale] || USER_BUBBLE_SIZE.normal}`}
                >
                  {msg.text}
                </div>
              ) : (
                <div className="w-full max-w-[98%] sm:max-w-[94%] space-y-2">
                  <div className="flex items-center gap-2 text-[12px] font-extrabold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
                    <Sparkles size={13} />
                    <span>Zyvra AI Guru</span>
                  </div>

                  {/* Readable Rich Message Body */}
                  <div className="rounded-2xl rounded-tl-sm px-4 py-4 sm:px-5 sm:py-4 dark:bg-[#1E293B]/80 bg-slate-50 border dark:border-slate-700/70 border-slate-200 text-slate-800 dark:text-slate-100 shadow-xs">
                    {msg.text ? (
                      <AiMessageRenderer content={msg.text} textScale={textScale} />
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400 italic text-[14.5px]">
                        {isHi ? 'सरल व सटीक व्याख्या तैयार की जा रही है…' : 'Preparing clear explanation…'}
                      </span>
                    )}
                    {msg.isStreaming && (
                      <span className="inline-block w-2 h-4 bg-amber-400 animate-pulse ml-1 align-middle rounded-xs" />
                    )}
                  </div>

                  {/* Micro Actions: Copy & Listen (44px min touch height) */}
                  {!msg.isStreaming && msg.text && (
                    <div className="flex items-center gap-2 pt-0.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.text, idx)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl text-[13px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100/70 dark:bg-slate-800/70 hover:bg-slate-200/80 dark:hover:bg-slate-800 transition-colors"
                        title="Copy explanation"
                      >
                        {copiedIndex === idx ? (
                          <>
                            <Check size={14} className="text-emerald-500" />
                            <span className="text-emerald-600 dark:text-emerald-400">{isHi ? 'कॉपी हो गया' : 'Copied'}</span>
                          </>
                        ) : (
                          <>
                            <Copy size={14} />
                            <span>{isHi ? 'कॉपी करें' : 'Copy'}</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSpeak(msg.text, idx)}
                        className={`inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl text-[13px] font-bold transition-colors ${
                          speakingIndex === idx
                            ? 'bg-amber-500 text-slate-950 shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-amber-700 dark:hover:text-amber-300 bg-slate-100/70 dark:bg-slate-800/70 hover:bg-amber-500/15'
                        }`}
                        title={speakingIndex === idx ? 'आवाज़ रोकें (Stop audio)' : 'स्पष्ट आवाज़ में सुनें (Listen aloud)'}
                      >
                        {speakingIndex === idx ? (
                          <>
                            <VolumeX size={15} />
                            <span>{isHi ? 'रोकें' : 'Stop'}</span>
                          </>
                        ) : (
                          <>
                            <Volume2 size={15} />
                            <span>{isHi ? 'सुनें (Listen)' : 'Listen'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}

          {/* Post-Answer Follow-Up Suggestions */}
          {hasModelReply && !loading && !errorMsg && (
            <div className="flex items-center gap-2 flex-wrap pt-1">
              {followUpPrompts.map((fp, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => handleSend(fp.prompt)}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl text-[13px] font-bold dark:bg-slate-900 bg-white border dark:border-slate-700 border-slate-200 hover:border-amber-500/60 text-slate-700 dark:text-slate-200 transition-colors inline-flex items-center gap-1.5 shadow-2xs"
                >
                  <Sparkles size={13} className="text-amber-500 shrink-0" />
                  <span>{isHi ? fp.labelHi : fp.labelEn}</span>
                </button>
              ))}
            </div>
          )}

          {loading && !messages.some((m) => m.isStreaming) && (
            <div className="flex items-center gap-2.5 text-[14px] text-slate-500 dark:text-slate-400 py-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-bounce" />
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-bounce [animation-delay:0.2s]" />
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-bounce [animation-delay:0.4s]" />
              <span className="ml-1 font-semibold">
                {isHi ? 'Zyvra AI उत्तर तैयार कर रहा है…' : 'Zyvra AI is writing your answer…'}
              </span>
            </div>
          )}

          {/* Actionable Error State with 1-Tap Retry */}
          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/35 text-rose-700 dark:text-rose-300 text-[14px] leading-snug flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-500" />
                <span className="font-medium break-words">{errorMsg}</span>
              </div>
              {lastFailedPayload && (
                <button
                  type="button"
                  onClick={() => handleSend(lastFailedPayload.prompt, { baseMessages: lastFailedPayload.baseMessages })}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[13px] font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
                >
                  <RotateCcw size={14} />
                  <span>{isHi ? 'पुनः प्रयास करें' : 'Retry'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Ergonomic Input Footer (No sharp inner focus outline, comfortable 15px input) */}
        <footer className="px-3.5 sm:px-5 pt-2 pb-3 sm:pb-4 border-t dark:border-slate-800 border-slate-200/80 dark:bg-[#0B1120]/95 bg-slate-50/90 backdrop-blur-md shrink-0">
          {isListening && (
            <div className="mb-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[13.5px] font-bold flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
                <span>
                  {voiceLang === 'hi-IN' ? 'सुन रहा हूँ… बोलिए (हिंदी)' : 'Listening… Speak now (English)'}
                </span>
              </span>
              <button
                type="button"
                onClick={toggleListening}
                className="min-h-[44px] px-3 text-[13px] font-extrabold text-rose-600 dark:text-rose-400 hover:underline"
              >
                Stop
              </button>
            </div>
          )}

          {/* Voice Language Toggle Row (>= 44px touch height) */}
          {speechSupported && (
            <div className="flex items-center justify-between mb-1">
              <button
                type="button"
                onClick={() => {
                  const nextLang = voiceLang === 'hi-IN' ? 'en-IN' : 'hi-IN';
                  setVoiceLang(nextLang);
                  if (recognitionRef.current) recognitionRef.current.lang = nextLang;
                  stopSpeaking();
                }}
                className="min-h-[44px] px-2 -ml-1 inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-600 hover:text-amber-600 dark:text-slate-300 dark:hover:text-amber-400 transition-colors rounded-xl"
                title={isHi ? 'वॉयस भाषा बदलें' : 'Switch voice language'}
              >
                <Mic size={14} className="text-amber-500 shrink-0" />
                <span>
                  {isHi ? 'वॉयस:' : 'Voice:'}{' '}
                  <strong className="text-amber-600 dark:text-amber-400 underline underline-offset-2">
                    {voiceLang === 'hi-IN' ? 'हिंदी' : 'English'}
                  </strong>
                </span>
              </button>

              <span className="text-[12px] text-slate-400 dark:text-slate-500">
                {isHi ? 'बोलकर या लिखकर पूछें' : 'Tap mic or type doubt'}
              </span>
            </div>
          )}

          <div className="flex items-end gap-2 dark:bg-slate-900 bg-white border dark:border-slate-700/90 border-slate-300 rounded-2xl px-3 py-2 transition-colors focus-within:border-amber-500 dark:focus-within:border-amber-500 shadow-2xs">
            <textarea
              ref={inputRef}
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                voiceLang === 'hi-IN'
                  ? 'अगला सवाल या डाउट पूछें…'
                  : 'Ask follow-up or doubt…'
              }
              className="flex-1 bg-transparent border-0 outline-none focus:outline-none focus-visible:outline-none focus:ring-0 resize-none text-[15px] leading-[1.45] min-h-[44px] max-h-[120px] py-2.5 overflow-y-auto dark:text-slate-100 text-slate-900 placeholder-slate-400 dark:placeholder-slate-500"
            />

            <div className="flex items-center gap-1.5 shrink-0">
              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleListening}
                  className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors ${
                    isListening
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-500 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  aria-label={isListening ? 'Stop listening' : 'Speak doubt'}
                  title={
                    language === 'hi'
                      ? (isListening ? 'माइक बंद करें' : `माइक से बोलें (${voiceLang === 'hi-IN' ? 'हिंदी' : 'English'})`)
                      : (isListening ? 'Stop microphone' : `Speak (${voiceLang === 'hi-IN' ? 'Hindi' : 'English'})`)
                  }
                >
                  {isListening ? <MicOff size={18} /> : <Mic size={18} />}
                </button>
              )}

              <button
                type="button"
                onClick={() => handleSend()}
                disabled={!inputText.trim() || loading}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold shadow-sm disabled:opacity-35 disabled:cursor-not-allowed transition-colors active:scale-95"
                aria-label="Send query"
              >
                <Send size={17} />
              </button>
            </div>
          </div>

          <div className="mt-2 text-center">
            <span className="text-[11.5px] text-slate-400 dark:text-slate-500 font-medium">
              ✦ Zyvra AI Guru • Exam-calibrated mentor with KaTeX math
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
