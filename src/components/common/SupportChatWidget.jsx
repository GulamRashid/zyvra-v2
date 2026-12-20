import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Send, Mail,
  Sparkles, RefreshCw, Bot, UserCheck
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { useLocation } from 'react-router-dom';
import useModalBack from '../../hooks/useModalBack';

const SUPPORT_EMAIL = 'zyvra.education@gmail.com';
const POLL_INTERVAL_MS = 3500;

const QUICK_PROMPTS_EN = [
  { label: 'Course Unlock', text: 'My purchased course or subject folder is not unlocked' },
  { label: 'Payment Issue', text: 'Payment was debited but test pass is not activated' },
  { label: 'Zyvra Coins', text: 'How do I redeem and use my Zyvra Coins?' },
  { label: 'Pass Validity', text: 'What is the validity period for Full Pass and mock tests?' },
  { label: 'Human Admin', text: 'I need to speak directly with the Zyvra Admin team' }
];

const QUICK_PROMPTS_HI = [
  { label: 'कोर्स अनलॉक', text: 'मेरा खरीदा हुआ कोर्स / फोल्डर अनलॉक नहीं हुआ है' },
  { label: 'पेमेंट समस्या', text: 'पैसे कट गए पर पास एक्टिवेट नहीं हुआ' },
  { label: 'ज़ीव्रा कॉइन्स', text: 'ज़ीव्रा कॉइन्स और रेफरल बोनस का उपयोग कैसे करें?' },
  { label: 'पास वैधता', text: 'फुल पास की वैधता और मॉक टेस्ट का क्या नियम है?' },
  { label: 'एडमिन से बात', text: 'मुझे ज़ीव्रा एडमिन से सीधे बात करनी है' }
];

export default function SupportChatWidget() {
  const { user, supabase } = useAuth();
  const { language } = useThemeLanguage();
  const location = useLocation();

  const [isOpen, setIsOpen] = useState(false);
  useModalBack(isOpen, () => setIsOpen(false), 'support-chat');

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);
  const [chatLang, setChatLang] = useState(language || 'en');
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [threadId, setThreadId] = useState(null);

  const messagesEndRef = useRef(null);
  const pollTimerRef = useRef(null);

  useEffect(() => {
    if (language) setChatLang(language);
  }, [language]);

  const isHindi = chatLang === 'hi';
  const quickPrompts = isHindi ? QUICK_PROMPTS_HI : QUICK_PROMPTS_EN;

  // Hide completely on admin routes or while in active live quiz
  const isExcludedRoute =
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/quiz') ||
    location.pathname.startsWith('/auth');

  const scrollToBottom = (smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  };

  // Fetch thread and messages via API
  const loadMessages = useCallback(async (isInitial = false) => {
    if (!user || !supabase) return;
    if (isInitial) setLoading(true);

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) return;

      const res = await fetch('/api/support-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ action: 'get_thread', language: chatLang })
      });

      if (res.ok) {
        const data = await res.json();
        if (data?.success) {
          if (data.thread?.id) setThreadId(data.thread.id);
          setMessages(data.messages || []);
        }
      }
    } catch (err) {
      console.warn('Could not poll support messages:', err);
    } finally {
      if (isInitial) setLoading(false);
    }
  }, [user, supabase, chatLang]);

  // Listen for open event triggered from Profile section
  useEffect(() => {
    const handleOpen = () => {
      setIsOpen(true);
      loadMessages(true);
    };
    window.addEventListener('zyvra:open-support-chat', handleOpen);
    return () => window.removeEventListener('zyvra:open-support-chat', handleOpen);
  }, [loadMessages]);

  // Poll for new messages when open
  useEffect(() => {
    if (!user || isExcludedRoute || !isOpen) return;

    loadMessages(false);

    const interval = setInterval(() => {
      loadMessages(false);
    }, POLL_INTERVAL_MS);

    pollTimerRef.current = interval;
    return () => clearInterval(interval);
  }, [user, isExcludedRoute, isOpen, loadMessages]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => scrollToBottom(false), 100);
    }
  }, [isOpen, messages.length]);

  const handleSendMessage = async (textToSend) => {
    const content = (textToSend || inputText).trim();
    if (!content || sending || !user) return;

    setInputText('');
    setSending(true);

    // Optimistic UI update for user message
    const tempId = `temp-${Date.now()}`;
    const optimisticMsg = {
      id: tempId,
      thread_id: threadId,
      sender_id: user.id,
      sender_role: 'user',
      sender_name: 'You',
      message: content,
      created_at: new Date().toISOString()
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    setTimeout(() => scrollToBottom(true), 50);

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;

      const res = await fetch('/api/support-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          action: 'send_message',
          message: content,
          thread_id: threadId,
          language: chatLang
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data?.success && data.message) {
          // Replace temp msg with real saved message and immediately append AI bot reply
          setMessages((prev) => {
            const updated = prev.map((m) => (m.id === tempId ? data.message : m));
            if (data.bot_reply) {
              const alreadyHasBot = updated.some((m) => m.id === data.bot_reply.id);
              if (!alreadyHasBot) {
                return [...updated, data.bot_reply];
              }
            }
            return updated;
          });
        }
      }
    } catch (err) {
      console.error('Failed to send support message:', err);
    } finally {
      setSending(false);
      setTimeout(() => scrollToBottom(true), 100);
    }
  };

  // Do not render anything when excluded or closed. Chat is strictly accessed via Profile section!
  if (isExcludedRoute || !user || !isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Zyvra Support Chat"
      className="fixed inset-0 sm:inset-auto sm:bottom-6 sm:right-6 z-50 w-full sm:w-[420px] h-full sm:h-[620px] sm:max-h-[85vh] sm:rounded-3xl dark:bg-[#0F172A] bg-white border dark:border-slate-800 border-slate-200 shadow-2xl flex flex-col overflow-hidden overscroll-contain animate-in fade-in slide-in-from-bottom-5 duration-200"
    >
      {/* Header */}
      <div className="p-3.5 sm:p-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white flex items-center justify-between shadow-sm shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative shrink-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-indigo-500/15 dark:bg-indigo-600/20 border border-indigo-400/30 flex items-center justify-center text-indigo-600 dark:text-white">
              <Bot size={20} />
            </div>
            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-white dark:border-slate-900" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold tracking-tight flex items-center gap-1.5 leading-none truncate">
              <span>{isHindi ? 'ज़ीव्रा AI सहायक व सपोर्ट' : 'Zyvra AI Assistant & Support'}</span>
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-300 font-medium block mt-1 truncate">
              {isHindi ? '24×7 तुरंत AI + आधिकारिक एडमिन' : '24×7 Instant AI + Admin Support'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* English / Hindi Medium Switcher */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setChatLang('en')}
              className={`min-h-[44px] min-w-[44px] px-3 rounded-lg transition-colors ${
                !isHindi
                  ? 'bg-indigo-600 dark:bg-white text-white dark:text-slate-950 font-bold shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="English Medium"
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setChatLang('hi')}
              className={`min-h-[44px] min-w-[44px] px-3 rounded-lg transition-colors ${
                isHindi
                  ? 'bg-amber-400 text-slate-950 font-bold shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="हिन्दी माध्यम"
            >
              हिन्दी
            </button>
          </div>

          <button
            type="button"
            onClick={() => loadMessages(false)}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
            title={isHindi ? 'रिफ्रेश करें' : 'Refresh chat'}
            aria-label={isHindi ? 'रिफ्रेश करें' : 'Refresh chat'}
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
            title={isHindi ? 'बंद करें' : 'Close chat'}
            aria-label={isHindi ? 'बंद करें' : 'Close chat'}
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Official Email Info Strip */}
      <div className="px-3.5 py-2 dark:bg-slate-900/90 bg-slate-100/90 border-b dark:border-slate-800 border-slate-200 flex items-center justify-between text-[11px] shrink-0">
        <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 truncate">
          <Mail size={13} className="text-indigo-500 shrink-0" />
          <span className="truncate">{isHindi ? 'ईमेल:' : 'Email:'} <strong className="text-slate-700 dark:text-slate-200">{SUPPORT_EMAIL}</strong></span>
        </div>
        <a
          href={`mailto:${SUPPORT_EMAIL}`}
          className="text-[11px] px-2 py-0.5 rounded-md bg-indigo-600/10 text-indigo-600 dark:text-indigo-400 font-bold hover:bg-indigo-600/20 transition-colors shrink-0"
        >
          {isHindi ? 'ईमेल भेजें' : 'Send Mail'}
        </a>
      </div>

      {/* Quick Prompts Bar (Always Available for 1-Tap Answers) */}
      <div className="px-3 py-2 border-b dark:border-slate-800/60 border-slate-200/60 dark:bg-slate-950/40 bg-slate-50/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        <span className="text-[11px] uppercase font-black tracking-wider text-indigo-500 shrink-0 flex items-center gap-1">
          <Sparkles size={11} /> {isHindi ? 'त्वरित विषय:' : 'Quick Topics:'}
        </span>
        {quickPrompts.map((prompt, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => handleSendMessage(prompt.text)}
            disabled={sending}
            className="text-[11px] font-bold px-2.5 py-1 rounded-full whitespace-nowrap dark:bg-slate-800 bg-white border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-700 hover:border-indigo-500 hover:text-indigo-500 transition-colors active:scale-95 shadow-xs"
          >
            {prompt.label}
          </button>
        ))}
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 dark:bg-[#0B1120] bg-slate-50/70">
        {/* Welcome Greeting from Zyvra */}
        <div className="p-3.5 rounded-2xl dark:bg-slate-900 bg-white border dark:border-slate-800 border-slate-200/80 shadow-xs space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-black uppercase text-indigo-500">
            <Bot size={13} />
            <span>{isHindi ? 'ज़ीव्रा 24×7 AI हेल्प डेस्क' : 'Zyvra 24×7 AI Support Desk'}</span>
          </div>
          <p className="text-xs dark:text-slate-300 text-slate-700 leading-relaxed">
            {isHindi
              ? 'नमस्ते! ज़ीव्रा स्टूडेंट हेल्प डेस्क में आपका स्वागत है। किसी भी कोर्स, टेस्ट, पेमेंट या कॉइन की समस्या का तुरंत समाधान पाने के लिए नीचे टाइप करें या ऊपर दिए क्विक बटन्स दबाएं।'
              : 'Namaste! Welcome to Zyvra Student Support. For instant assistance with courses, tests, payments, or coins, tap any quick topic above or type your query below.'}
          </p>
        </div>

        {/* Chat Messages */}
        {messages.map((msg, index) => {
          const isUser = msg.sender_role === 'user';
          const isBot = msg.sender_role === 'bot';
          const timeStr = msg.created_at
            ? new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '';

          return (
            <div
              key={msg.id || index}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs font-medium leading-relaxed shadow-xs ${
                  isUser
                    ? 'bg-indigo-600 text-white rounded-br-xs'
                    : isBot
                    ? 'dark:bg-slate-900 bg-white dark:text-slate-100 text-slate-800 border dark:border-indigo-500/40 border-indigo-200 rounded-bl-xs'
                    : 'dark:bg-emerald-950/30 bg-emerald-50 dark:text-emerald-100 text-emerald-900 border dark:border-emerald-500/40 border-emerald-300 rounded-bl-xs'
                }`}
              >
                {!isUser && (
                  <div className="flex items-center gap-1.5 mb-1">
                    {isBot ? (
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 flex items-center gap-1">
                        <Bot size={10} />
                        {isHindi ? 'ज़ीव्रा AI सहायक' : 'Zyvra AI Assistant'}
                      </span>
                    ) : (
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                        <UserCheck size={10} />
                        {isHindi ? 'ज़ीव्रा आधिकारिक एडमिन' : 'Zyvra Official Admin'}
                      </span>
                    )}
                  </div>
                )}
                <p className="whitespace-pre-wrap break-words">{msg.message}</p>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 px-1 tabular-nums">{timeStr}</span>
            </div>
          );
        })}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Area */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSendMessage();
        }}
        className="p-2.5 sm:p-3 dark:bg-slate-900 bg-white border-t dark:border-slate-800 border-slate-200 flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder={isHindi ? 'अपना सवाल या समस्या यहाँ लिखें…' : 'Type your question or issue here…'}
          className="flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-200 text-xs font-medium dark:text-white text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:border-indigo-500 transition-colors"
        />
        <button
          type="submit"
          disabled={!inputText.trim() || sending}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white shadow-sm transition-colors active:scale-95 shrink-0"
          title={isHindi ? 'संदेश भेजें' : 'Send message'}
          aria-label={isHindi ? 'संदेश भेजें' : 'Send message'}
        >
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
