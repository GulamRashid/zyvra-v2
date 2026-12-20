import { useEffect, useRef, useState, useCallback } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Gift,
  KeyRound,
  Smartphone,
  Loader2,
  X
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import LanguageToggle from '../../components/common/LanguageToggle';
import ThemeToggle from '../../components/common/ThemeToggle';
import { ensureReferralCode } from '../../lib/referrals';

const RESEND_SECONDS = 45;

function isValidEmail(val) {
  return /^[^\s@]+@(?:[^\s@.]+\.)+[^\s@.]{2,}$/.test(String(val).trim());
}

function formatAuthError(authError, language) {
  const detail = authError?.message || (typeof authError === 'string' ? authError : '');
  const isHi = language === 'hi';

  if (!detail) {
    return isHi ? 'कुछ गलत हो गया। कृपया पुनः प्रयास करें।' : 'Something went wrong. Please try again.';
  }
  if (/two devices/i.test(detail)) {
    return isHi
      ? 'यह खाता पहले से ही दो डिवाइस पर लॉगिन है। किसी अन्य डिवाइस से लॉगआउट करें, फिर प्रयास करें।'
      : 'This account is already active on two devices. Sign out from another device, then try again.';
  }
  if (/invalid login credentials|invalid_credentials/i.test(detail)) {
    return isHi
      ? 'गलत ईमेल या पासवर्ड। कृपया जाँच कर पुनः प्रयास करें या पासवर्ड रीसेट करें।'
      : 'Invalid email or password. Please check your credentials or reset your password.';
  }
  if (/user already registered|already registered/i.test(detail)) {
    return isHi
      ? 'यह ईमेल पहले से पंजीकृत है। कृपया साइन इन करें।'
      : 'An account with this email already exists. Please sign in instead.';
  }
  if (/rate limit|over_email_send_rate_limit/i.test(detail)) {
    return isHi
      ? 'बहुत अधिक अनुरोध। कृपया 1 मिनट बाद पुनः प्रयास करें।'
      : 'Email rate limit reached. Please wait a minute before requesting another code.';
  }
  if (/expired/i.test(detail)) {
    return isHi
      ? 'सत्यापन कोड समाप्त (expired) हो गया है। कृपया नया कोड मंगाएं।'
      : 'This verification code has expired. Please request a new one.';
  }
  if (/invalid.*token|token.*invalid|otp.*invalid|invalid.*code/i.test(detail)) {
    return isHi
      ? 'गलत 6-अंकीय कोड। कृपया सही कोड दर्ज करें।'
      : 'Invalid 6-digit code. Please check and try again.';
  }
  if (/password.*least 6|password.*least 8/i.test(detail)) {
    return isHi
      ? 'पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।'
      : 'Password must be at least 8 characters long.';
  }
  if (/network|failed to fetch/i.test(detail)) {
    return isHi
      ? 'इंटरनेट कनेक्शन में समस्या है। कृपया नेटवर्क जाँचें।'
      : 'Network connection issue. Please check your internet connection.';
  }

  return detail;
}

export default function AuthPage() {
  const [searchParams] = useSearchParams();
  // 'signin' | 'signup' | 'otp' | 'recovery'
  const [mode, setMode] = useState(() => {
    const requested = searchParams.get('mode');
    const hasRef = Boolean(searchParams.get('ref'));
    if (requested === 'signup' || hasRef) return 'signup';
    return 'signin';
  });
  // 'form' | 'verify' | 'mfa'
  const [step, setStep] = useState('form');
  const [mfaFactorId, setMfaFactorId] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState(Array(6).fill(''));
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [deviceConflictModal, setDeviceConflictModal] = useState(false);
  const [takeoverBusy, setTakeoverBusy] = useState(false);
  const [takeoverError, setTakeoverError] = useState('');

  useEffect(() => {
    if (!deviceConflictModal) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !takeoverBusy) {
        setDeviceConflictModal(false);
        setTakeoverError('');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [deviceConflictModal, takeoverBusy]);

  const [refCode, setRefCode] = useState(() => {
    try {
      const code = searchParams.get('ref') ||
        sessionStorage.getItem('zyvra_ref_code') ||
        localStorage.getItem('zyvra_ref_code') ||
        '';
      if (code) {
        sessionStorage.setItem('zyvra_ref_code', code);
        localStorage.setItem('zyvra_ref_code', code);
      }
      return code.trim().toUpperCase();
    } catch {
      return '';
    }
  });
  const [showReferralInput, setShowReferralInput] = useState(() => Boolean(refCode));

  const emailInputRef = useRef(null);
  const inputRefs = useRef([]);
  const { user, loading, supabase, enterGuestMode, guestDemoEnabled, configurationError } = useAuth();
  const { language } = useThemeLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const destination = location.state?.from?.pathname || '/';

  // Listen to ref param changes
  useEffect(() => {
    const urlRef = searchParams.get('ref');
    if (urlRef) {
      const cleaned = urlRef.trim().toUpperCase();
      setRefCode(cleaned);
      setShowReferralInput(true);
      setMode('signup');
      try {
        sessionStorage.setItem('zyvra_ref_code', cleaned);
        localStorage.setItem('zyvra_ref_code', cleaned);
      } catch {
        // ignore
      }
    }
  }, [searchParams]);

  // Redirect if already authenticated and MFA is complete (skips when user is actively in 'verify' or 'mfa' flow)
  useEffect(() => {
    let active = true;
    if (!loading && user && step !== 'mfa' && step !== 'verify') {
      if (supabase?.auth?.mfa) {
        supabase.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data: aal, error: aalErr }) => {
          if (!active) return;
          if (!aalErr && aal?.currentLevel === 'aal1' && aal?.nextLevel === 'aal2') {
            // User has 2FA enabled! Prompt for 2FA code
            supabase.auth.mfa.listFactors().then(({ data: factors }) => {
              if (!active) return;
              const totp = factors?.totp?.find((f) => f.status === 'verified')
                || factors?.all?.find((f) => f.status === 'verified')
                || factors?.totp?.[0];
              if (totp) {
                setMfaFactorId(totp.id);
                setStep('mfa');
                setOtp(Array(6).fill(''));
                return;
              }
              navigate(destination, { replace: true });
            }).catch(() => navigate(destination, { replace: true }));
          } else {
            navigate(destination, { replace: true });
          }
        }).catch(() => navigate(destination, { replace: true }));
      } else {
        navigate(destination, { replace: true });
      }
    }
    return () => { active = false; };
  }, [loading, user, destination, navigate, step, supabase]);

  // Cooldown countdown timer
  useEffect(() => {
    if (!cooldown) return undefined;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  // Focus on OTP input when verify or mfa step opens
  useEffect(() => {
    if (step === 'verify' || step === 'mfa') {
      const timer = setTimeout(() => {
        inputRefs.current[0]?.focus();
      }, 60);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [step]);

  // Smooth mode switcher
  const switchMode = (newMode) => {
    setMode(newMode);
    setStep('form');
    setPassword('');
    setPasswordConfirm('');
    setError('');
    setMessage('');
    setTimeout(() => {
      emailInputRef.current?.focus();
    }, 60);
  };

  const handleSendOtp = async (event, currentMode = mode) => {
    event?.preventDefault();
    setError('');
    setMessage('');
    if (!supabase) { setError(configurationError); return; }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError(language === 'hi' ? 'कृपया अपना ईमेल पता दर्ज करें।' : 'Enter your email address first.');
      emailInputRef.current?.focus();
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      setError(language === 'hi' ? 'कृपया एक मान्य ईमेल पता दर्ज करें (उदा. student@gmail.com)।' : 'Please enter a valid email address (e.g. student@gmail.com).');
      emailInputRef.current?.focus();
      return;
    }
    if (currentMode === 'signup' && password && password.length < 8) {
      setError(language === 'hi' ? 'पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।' : 'Password must be at least 8 characters.');
      return;
    }
    if (currentMode === 'signup' && password && password !== passwordConfirm) {
      setError(language === 'hi' ? 'पासवर्ड मेल नहीं खा रहे हैं।' : 'Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = currentMode === 'recovery'
        ? await supabase.auth.resetPasswordForEmail(cleanEmail)
        : await supabase.auth.signInWithOtp({
          email: cleanEmail,
          options: { shouldCreateUser: currentMode === 'signup' }
        });
      if (authError) throw authError;

      setStep('verify');
      setOtp(Array(6).fill(''));
      setCooldown(RESEND_SECONDS);
      setMessage(currentMode === 'recovery'
        ? (language === 'hi'
            ? `${cleanEmail} पर पासवर्ड रीसेट कोड भेजा गया है। इनबॉक्स/स्पैम चेक करें।`
            : `A password reset code was sent to ${cleanEmail}. Check your inbox/spam.`)
        : (language === 'hi'
            ? `${cleanEmail} पर 6-अंकों का वेरिफिकेशन कोड भेज दिया गया है।`
            : `A 6-digit verification code was sent to ${cleanEmail}.`));
    } catch (authError) {
      setError(formatAuthError(authError, language));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = useCallback(async (event) => {
    event?.preventDefault?.();
    setError('');
    if (!supabase) { setError(configurationError); return; }

    const token = otp.join('');
    if (!/^\d{6}$/.test(token)) {
      setError(language === 'hi' ? 'जारी रखने के लिए सभी 6 अंक दर्ज करें।' : 'Enter all six digits to continue.');
      return;
    }
    if (mode === 'recovery' && password.length < 8) {
      setError(language === 'hi' ? 'कम से कम 8 अक्षरों का पासवर्ड चुनें।' : 'Choose a password with at least 8 characters.');
      return;
    }
    if (mode === 'recovery' && password !== passwordConfirm) {
      setError(language === 'hi' ? 'पासवर्ड मेल नहीं खा रहे हैं।' : 'Passwords do not match.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    setBusy(true);
    try {
      let authRes = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token,
        type: mode === 'recovery' ? 'recovery' : 'email'
      });

      // Fallback: If verifying as 'email' fails on signup, retry as 'signup' type
      if (authRes.error && mode === 'signup') {
        const retry = await supabase.auth.verifyOtp({
          email: cleanEmail,
          token,
          type: 'signup'
        });
        if (!retry.error) authRes = retry;
      }

      if (authRes.error) throw authRes.error;
      const authData = authRes.data;

      if (authData?.user) {
        if (mode === 'recovery') {
          const { error: passwordError } = await supabase.auth.updateUser({ password });
          if (passwordError) throw passwordError;
          setMessage(language === 'hi' ? 'आपका पासवर्ड रीसेट हो गया है। आप लॉगिन हो चुके हैं।' : 'Your password has been reset. You are now signed in.');
          setTimeout(() => navigate(destination, { replace: true }), 1200);
          return;
        }
        if (mode === 'signup' && password) {
          const { error: passwordError } = await supabase.auth.updateUser({ password });
          if (passwordError) {
            throw passwordError;
          }
        }
        if (mode === 'signup' || mode === 'otp') {
          await ensureReferralCode(supabase, authData.user.id);
        }
        const { data: mfaData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (mfaData?.nextLevel === 'aal2' && mfaData?.currentLevel !== 'aal2') {
          const { data: factors } = await supabase.auth.mfa.listFactors();
          const totp = factors?.totp?.find((f) => f.status === 'verified')
            || factors?.all?.find((f) => f.status === 'verified')
            || factors?.totp?.[0];
          if (totp) {
            setMfaFactorId(totp.id);
            setStep('mfa');
            setOtp(Array(6).fill(''));
            setMessage(language === 'hi'
              ? 'Google Authenticator ऐप में दिख रहा 6-अंकों का कोड दर्ज करें।'
              : 'Enter the 6-digit code from your Google Authenticator app.');
            return;
          }
        }
        navigate(destination, { replace: true });
      }
    } catch (authError) {
      setError(formatAuthError(authError, language));
    } finally {
      setBusy(false);
    }
  }, [supabase, configurationError, otp, mode, password, passwordConfirm, email, language, destination, navigate]);

  // 2FA TOTP verification
  const handleVerifyMfa = useCallback(async (event) => {
    event?.preventDefault?.();
    setError('');
    if (!supabase) { setError(configurationError); return; }

    const token = otp.join('');
    if (!/^\d{6}$/.test(token)) {
      setError(language === 'hi' ? 'कृपया सभी 6 अंक दर्ज करें।' : 'Enter all six digits.');
      return;
    }
    if (!mfaFactorId) {
      setError(language === 'hi' ? '2FA सत्र अमान्य है। कृपया पुनः लॉगिन करें।' : 'Invalid 2FA session. Please sign in again.');
      return;
    }

    setBusy(true);
    try {
      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId: mfaFactorId,
        code: token
      });
      if (verifyErr) throw verifyErr;

      navigate(destination, { replace: true });
    } catch (err) {
      console.warn('MFA challenge failed:', err);
      setError(language === 'hi'
        ? 'गलत 2FA कोड। कृपया Google Authenticator ऐप में दिख रहा ताज़ा कोड दर्ज करें।'
        : 'Invalid 2FA code. Please check your Google Authenticator app and try again.');
    } finally {
      setBusy(false);
    }
  }, [supabase, configurationError, otp, mfaFactorId, destination, navigate, language]);

  // Auto-verify when 6 digits are typed or pasted
  useEffect(() => {
    const token = otp.join('');
    if (token.length === 6 && /^\d{6}$/.test(token) && !busy) {
      if (step === 'verify') {
        if (mode === 'recovery' && (!password || password.length < 8 || password !== passwordConfirm)) {
          return;
        }
        handleVerifyOtp();
      } else if (step === 'mfa') {
        handleVerifyMfa();
      }
    }
  }, [otp, step, busy, mode, password, passwordConfirm, handleVerifyOtp, handleVerifyMfa]);

  const handlePasswordSignIn = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    if (!supabase) { setError(configurationError); return; }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError(language === 'hi' ? 'कृपया अपना ईमेल दर्ज करें।' : 'Please enter your email.');
      emailInputRef.current?.focus();
      return;
    }
    if (!password) {
      setError(language === 'hi' ? 'कृपया पासवर्ड दर्ज करें।' : 'Please enter your password.');
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password
      });
      if (authError) throw authError;

      // Check if user has 2FA (MFA) enabled
      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aalData?.currentLevel === 'aal1' && aalData?.nextLevel === 'aal2') {
        const { data: factors } = await supabase.auth.mfa.listFactors();
        const totp = factors?.totp?.find((f) => f.status === 'verified')
          || factors?.all?.find((f) => f.status === 'verified')
          || factors?.totp?.[0];
        if (totp) {
          setMfaFactorId(totp.id);
          setStep('mfa');
          setOtp(Array(6).fill(''));
          setMessage(language === 'hi'
            ? 'Google Authenticator ऐप में दिख रहा 6-अंकों का कोड दर्ज करें।'
            : 'Enter the 6-digit code from your Google Authenticator app.');
          return;
        }
      }
    } catch (authError) {
      const detail = authError?.message || (typeof authError === 'object' ? JSON.stringify(authError) : String(authError));
      if (/two devices|already signed in|already active/i.test(detail)) {
        setDeviceConflictModal(true);
        setError('');
        return;
      }
      setError(formatAuthError(authError, language));
    } finally {
      setBusy(false);
    }
  };

  const handleForceTakeoverLogin = async (mode = 'oldest') => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password || !supabase) return;

    setTakeoverBusy(true);
    setTakeoverError('');

    try {
      // 1. Evict oldest session via rate-limited server endpoint so a slot is freed
      const evictRes = await fetch('/api/evict-device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password })
      });
      const rpcData = await evictRes.json().catch(() => null);

      if (!evictRes.ok || rpcData?.success === false) {
        throw new Error(rpcData?.error || 'Unable to sign out prior device.');
      }

      // 2. Sign in on this device now that slot is open
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password
      });

      if (signInError) throw signInError;

      // If user chose Manage Devices, also sign out all other active sessions cleanly and open Profile Device Security
      if (mode === 'manage') {
        try {
          await supabase.auth.signOut({ scope: 'others' });
        } catch { /* best-effort signOut of other sessions */ }
        setDeviceConflictModal(false);
        navigate('/profile', { replace: true });
        return;
      }

      // Close modal on success & proceed to app
      setDeviceConflictModal(false);
      navigate(destination, { replace: true });
    } catch (err) {
      setTakeoverError(formatAuthError(err, language));
    } finally {
      setTakeoverBusy(false);
    }
  };

  const handleGoogleAuth = async () => {
    setError('');
    if (!supabase) { setError(configurationError); return; }
    setBusy(true);
    try {
      const redirectPath = destination && destination !== '/auth' ? destination : '/';
      const redirectUrl = `${window.location.origin}${redirectPath}`;
      const { error: authError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
          queryParams: {
            access_type: 'offline',
            prompt: 'consent'
          }
        }
      });
      if (authError) throw authError;
    } catch (authError) {
      setError(formatAuthError(authError, language));
      setBusy(false);
    }
  };

  const handleOtpPaste = (event) => {
    event.preventDefault();
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const next = Array(6).fill('');
    pasted.split('').forEach((digit, i) => { next[i] = digit; });
    setOtp(next);
    const targetIndex = Math.min(pasted.length, 5);
    inputRefs.current[targetIndex]?.focus();
  };

  const updateOtpDigit = (index, value) => {
    if (!/^\d{0,6}$/.test(value)) return;
    const next = [...otp];
    if (value.length > 1) {
      value.slice(0, 6 - index).split('').forEach((digit, offset) => {
        next[index + offset] = digit;
      });
      setOtp(next);
      inputRefs.current[Math.min(index + value.length, 5)]?.focus();
      return;
    }
    next[index] = value;
    setOtp(next);
    if (value && index < 5) inputRefs.current[index + 1]?.focus();
  };

  const handleOtpKey = (index, event) => {
    if (event.key === 'Backspace') {
      if (!otp[index] && index > 0) {
        const next = [...otp];
        next[index - 1] = '';
        setOtp(next);
        inputRefs.current[index - 1]?.focus();
      }
    } else if (event.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const guestEntry = () => {
    try {
      enterGuestMode();
      navigate(destination, { replace: true });
    } catch (guestError) {
      setError(guestError.message);
    }
  };

  return (
    <main className="zyvra-auth-body relative min-h-screen min-h-[100svh] w-full overflow-x-hidden flex flex-col justify-between px-4 py-5 sm:p-6 bg-[#f8fafc] dark:bg-[#090d16] text-slate-900 dark:text-slate-100 transition-colors duration-300">
      {/* Subtle GPU-Accelerated Ambient Aurora */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="zyvra-aurora-orb absolute -top-28 left-1/2 -translate-x-1/2 w-[420px] h-[260px] rounded-full bg-indigo-500/15 dark:bg-indigo-500/20 blur-3xl" />
        <div
          className="zyvra-aurora-orb absolute -bottom-24 right-1/4 w-[320px] h-[220px] rounded-full bg-amber-400/12 dark:bg-sky-500/15 blur-3xl"
          style={{ animationDelay: '-4s' }}
        />
      </div>

      {/* Minimal Top Toggle Bar */}
      <div className="relative z-10 flex items-center justify-end gap-2 w-full max-w-5xl mx-auto">
        <LanguageToggle compact={true} />
        <ThemeToggle />
      </div>

      {/* Centered Minimalist Brand + 1-Line + Auth Card */}
      <div className="relative z-10 w-full max-w-[390px] mx-auto my-auto py-6 flex flex-col items-center">
        {/* Original Zyvra Logo + Wordmark */}
        <a
          href="/"
          className="zyvra-fade-rise-1 flex flex-col items-center mb-2.5 group focus:outline-none"
          aria-label="ZYVRA"
        >
          <div className="relative flex items-center justify-center mb-2.5">
            <div className="zyvra-logo-ring absolute w-16 h-16 rounded-2xl border border-indigo-500/35 dark:border-indigo-400/35" aria-hidden="true" />
            <div className="zyvra-logo-float relative w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-500/15">
              <img
                src="/logo-192.png"
                alt="ZYVRA"
                width={48}
                height={48}
                className="w-12 h-12 object-contain rounded-xl"
              />
            </div>
          </div>
          <h1 className="zyvra-auth-display text-2xl font-bold text-slate-900 dark:text-white m-0">
            ZYVRA
          </h1>
        </a>

        {/* Single Concise Line About the App */}
        <p className="zyvra-fade-rise-2 text-[13px] sm:text-sm font-normal text-center text-slate-500 dark:text-slate-400 mb-6 max-w-[310px] leading-relaxed">
          {step === 'mfa'
            ? (language === 'hi' ? 'Google Authenticator से 6-अंकों का कोड दर्ज करें।' : 'Enter the 6-digit code from your authenticator app.')
            : step === 'verify'
            ? (mode === 'recovery'
                ? (language === 'hi' ? 'ईमेल कोड दर्ज करें और नया पासवर्ड चुनें।' : 'Enter your email code and set a new password.')
                : (language === 'hi' ? `${email.trim().toLowerCase()} पर भेजा गया कोड दर्ज करें।` : `Enter the 6-digit code sent to ${email.trim().toLowerCase()}.`))
            : mode === 'recovery'
            ? (language === 'hi' ? 'पासवर्ड रीसेट कोड पाने के लिए अपना ईमेल दर्ज करें।' : 'Enter your email to receive a password reset code.')
            : mode === 'otp'
            ? (language === 'hi' ? 'बिना पासवर्ड के ईमेल OTP से साइन इन करें।' : 'Sign in instantly with a 6-digit email code.')
            : (language === 'hi'
                ? 'प्रतियोगी परीक्षाओं के लिए मॉक टेस्ट और स्मार्ट नोट्स।'
                : 'Focused mock tests & smart chapter notes for competitive exams.')}
        </p>

        {/* Glass Auth Card */}
        <section className="zyvra-fade-rise-3 w-full rounded-3xl border border-slate-200/90 dark:border-slate-800/90 bg-white/85 dark:bg-slate-900/75 backdrop-blur-xl p-5 sm:p-6 shadow-xl shadow-slate-200/60 dark:shadow-2xl dark:shadow-black/40">
          {/* Active Referral code banner on signup */}
          {refCode && mode === 'signup' && step === 'form' && (
            <div className="mb-4 p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-2.5 text-xs">
              <Gift size={15} className="text-amber-500 shrink-0" />
              <div className="min-w-0">
                <strong className="text-emerald-700 dark:text-emerald-300">
                  {language === 'hi' ? 'रेफरल कोड:' : 'Invite code:'} {refCode}
                </strong>
              </div>
            </div>
          )}

          {/* STEP: MFA / 2FA CHALLENGE */}
          {step === 'mfa' ? (
            <>
              <button
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 mb-3 min-h-[44px]"
                type="button"
                onClick={async () => {
                  await supabase?.auth?.signOut?.().catch(() => {});
                  setStep('form');
                  setError('');
                  setMessage('');
                }}
              >
                <ArrowLeft size={14} /> {language === 'hi' ? 'लॉगिन रद्द करें' : 'Cancel & sign out'}
              </button>

              <form onSubmit={handleVerifyMfa} className="space-y-4">
                <div
                  className="otp-inputs"
                  aria-label="Six-digit 2FA code"
                  onPaste={handleOtpPaste}
                >
                  {otp.map((digit, index) => (
                    <input
                      key={index}
                      ref={(element) => { inputRefs.current[index] = element; }}
                      aria-label={`2FA Digit ${index + 1}`}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={1}
                      value={digit}
                      onChange={(event) => updateOtpDigit(index, event.target.value)}
                      onKeyDown={(event) => handleOtpKey(index, event)}
                    />
                  ))}
                </div>

                <button
                  type="submit"
                  className="zyvra-cta-shimmer w-full min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-sm font-bold flex items-center justify-center gap-2 transition shadow-lg shadow-indigo-600/25 disabled:opacity-50"
                  disabled={busy}
                >
                  {busy ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 size={16} className="animate-spin" />
                      {language === 'hi' ? 'सत्यापित हो रहा है…' : 'Verifying…'}
                    </span>
                  ) : (
                    language === 'hi' ? <>2FA कोड सत्यापित करें <ArrowRight size={16} /></> : <>Verify 2FA Code <ArrowRight size={16} /></>
                  )}
                </button>
              </form>
            </>
          ) : step === 'verify' ? (
            <>
              <button
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 mb-3 min-h-[44px]"
                type="button"
                onClick={() => { setStep('form'); setError(''); setMessage(''); }}
              >
                <ArrowLeft size={14} /> {language === 'hi' ? 'ईमेल बदलें / वापस जाएं' : 'Change email / Go back'}
              </button>

              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div
                  className="otp-inputs"
                  aria-label="Six-digit verification code"
                  onPaste={handleOtpPaste}
                >
                  {otp.map((digit, index) => (
                    <input
                      key={index}
                      ref={(element) => { inputRefs.current[index] = element; }}
                      aria-label={`Digit ${index + 1}`}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete={index === 0 ? 'one-time-code' : 'off'}
                      maxLength={1}
                      value={digit}
                      onChange={(event) => updateOtpDigit(index, event.target.value)}
                      onKeyDown={(event) => handleOtpKey(index, event)}
                    />
                  ))}
                </div>

                {mode === 'recovery' && (
                  <div className="space-y-3">
                    <div className="input-with-icon">
                      <KeyRound size={17} />
                      <input
                        className="text-input"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        placeholder={language === 'hi' ? 'नया पासवर्ड (कम से कम 8 अक्षर)' : 'New password (min 8 chars)'}
                      />
                    </div>

                    <div className="input-with-icon">
                      <KeyRound size={17} />
                      <input
                        className="text-input"
                        type="password"
                        value={passwordConfirm}
                        onChange={(event) => setPasswordConfirm(event.target.value)}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        placeholder={language === 'hi' ? 'पासवर्ड की पुष्टि करें' : 'Confirm new password'}
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  className="zyvra-cta-shimmer w-full min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-sm font-bold flex items-center justify-center gap-2 transition shadow-lg shadow-indigo-600/25 disabled:opacity-50"
                  disabled={busy}
                >
                  {busy ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 size={16} className="animate-spin" />
                      {mode === 'recovery'
                        ? (language === 'hi' ? 'पासवर्ड रीसेट हो रहा है…' : 'Resetting password…')
                        : (language === 'hi' ? 'सत्यापित हो रहा है…' : 'Verifying…')}
                    </span>
                  ) : mode === 'recovery' ? (
                    language === 'hi' ? <>पासवर्ड बदलें और लॉगिन करें <ArrowRight size={16} /></> : <>Reset password &amp; sign in <ArrowRight size={16} /></>
                  ) : (
                    language === 'hi' ? <>सत्यापित करें और आगे बढ़ें <ArrowRight size={16} /></> : <>Verify &amp; Continue <ArrowRight size={16} /></>
                  )}
                </button>
              </form>

              <div className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">
                {cooldown ? (
                  <span>{language === 'hi' ? 'दोबारा कोड भेजें ' : 'Resend code in '}<strong>00:{String(cooldown).padStart(2, '0')}</strong></span>
                ) : (
                  <button className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline min-h-[44px] inline-flex items-center px-2" type="button" disabled={busy} onClick={handleSendOtp}>
                    {language === 'hi' ? 'कोड दोबारा भेजें' : 'Resend code'}
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              {/* SLIDING PILL SEGMENTED CONTROL: SIGN IN vs SIGN UP */}
              {(mode === 'signin' || mode === 'signup') && (
                <div
                  className="relative grid grid-cols-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800/90 mb-4"
                  role="tablist"
                >
                  <div
                    className="zyvra-tab-slider absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-xl bg-indigo-600 shadow-md shadow-indigo-600/25"
                    style={{ transform: mode === 'signup' ? 'translateX(100%)' : 'translateX(0%)' }}
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    className={`relative z-10 py-2 min-h-[44px] rounded-xl text-xs font-bold transition-colors ${
                      mode === 'signin'
                        ? 'text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                    onClick={() => switchMode('signin')}
                  >
                    {language === 'hi' ? 'साइन इन' : 'Sign In'}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signup'}
                    className={`relative z-10 py-2 min-h-[44px] rounded-xl text-xs font-bold transition-colors ${
                      mode === 'signup'
                        ? 'text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                    onClick={() => switchMode('signup')}
                  >
                    {language === 'hi' ? 'साइन अप' : 'Sign Up'}
                  </button>
                </div>
              )}

              {(mode === 'otp' || mode === 'recovery') && (
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 mb-2 min-h-[44px]"
                >
                  <ArrowLeft size={14} /> {language === 'hi' ? 'वापस साइन इन पर' : 'Back to Sign In'}
                </button>
              )}

              {/* 1. SIGN IN FORM */}
              {mode === 'signin' && (
                <form onSubmit={handlePasswordSignIn} className="space-y-3">
                  <input
                    ref={emailInputRef}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/45 transition"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    placeholder={language === 'hi' ? 'ईमेल पता' : 'Email address'}
                    aria-label={language === 'hi' ? 'ईमेल पता' : 'Email address'}
                    autoComplete="email"
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    enterKeyHint="next"
                  />

                  <div className="relative">
                    <input
                      id="auth-signin-password"
                      className="w-full px-3.5 py-2.5 pr-12 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/45 transition"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      required
                      placeholder={language === 'hi' ? 'पासवर्ड' : 'Password'}
                      aria-label={language === 'hi' ? 'पासवर्ड' : 'Password'}
                      autoComplete="current-password"
                      enterKeyHint="done"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-pressed={showPassword}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-xs px-0.5">
                    <button
                      type="button"
                      onClick={() => switchMode('otp')}
                      className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline min-h-[44px] inline-flex items-center"
                    >
                      {language === 'hi' ? 'ईमेल OTP से लॉगिन' : 'Use Email OTP'}
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('recovery')}
                      className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 min-h-[44px] inline-flex items-center transition"
                    >
                      {language === 'hi' ? 'पासवर्ड भूल गए?' : 'Forgot password?'}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="zyvra-cta-shimmer w-full min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-sm font-bold flex items-center justify-center gap-2 transition shadow-lg shadow-indigo-600/25 disabled:opacity-50"
                  >
                    {busy ? (
                      <span className="inline-flex items-center gap-2">
                        <Loader2 size={16} className="animate-spin" />
                        {language === 'hi' ? 'लॉगिन हो रहा है…' : 'Signing in…'}
                      </span>
                    ) : (
                      <span>{language === 'hi' ? 'साइन इन करें' : 'Sign In'}</span>
                    )}
                  </button>
                </form>
              )}

              {/* 2. CREATE ACCOUNT / SIGN UP FORM */}
              {mode === 'signup' && (
                <form onSubmit={handleSendOtp} className="space-y-3">
                  <input
                    ref={emailInputRef}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/45 transition"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    placeholder={language === 'hi' ? 'ईमेल पता' : 'Email address'}
                    aria-label={language === 'hi' ? 'ईमेल पता' : 'Email address'}
                    autoComplete="email"
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    enterKeyHint="next"
                  />

                  <div className="relative">
                    <input
                      id="auth-signup-password"
                      className="w-full px-3.5 py-2.5 pr-12 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/45 transition"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      minLength={8}
                      placeholder={language === 'hi' ? 'पासवर्ड (कम से कम 8 अक्षर)' : 'Password (min 8 characters)'}
                      aria-label={language === 'hi' ? 'पासवर्ड बनाएं' : 'Create password'}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-pressed={showPassword}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>

                  {password && (
                    <input
                      className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/45 transition"
                      type="password"
                      value={passwordConfirm}
                      onChange={(event) => setPasswordConfirm(event.target.value)}
                      minLength={8}
                      placeholder={language === 'hi' ? 'पासवर्ड की पुष्टि करें' : 'Confirm password'}
                      aria-label={language === 'hi' ? 'पासवर्ड की पुष्टि करें' : 'Confirm password'}
                      autoComplete="new-password"
                    />
                  )}

                  {refCode ? (
                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-emerald-700 dark:text-emerald-300 truncate">
                        {language === 'hi' ? `रेफरल: ${refCode}` : `Referral: ${refCode}`}
                      </span>
                      <button
                        type="button"
                        className="text-slate-400 hover:text-rose-500 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg"
                        aria-label={language === 'hi' ? 'रेफरल कोड हटाएं' : 'Remove referral code'}
                        onClick={() => {
                          setRefCode('');
                          setShowReferralInput(false);
                          try {
                            sessionStorage.removeItem('zyvra_ref_code');
                            localStorage.removeItem('zyvra_ref_code');
                          } catch {
                            // ignore
                          }
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : showReferralInput ? (
                    <div className="flex items-center gap-2">
                      <input
                        id="auth-referral-input"
                        className="flex-1 px-3 py-2 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800 text-xs uppercase font-mono tracking-wider text-slate-900 dark:text-white"
                        value={refCode}
                        onChange={(event) => {
                          const val = event.target.value.trim().toUpperCase();
                          setRefCode(val);
                          if (val) {
                            sessionStorage.setItem('zyvra_ref_code', val);
                            localStorage.setItem('zyvra_ref_code', val);
                          } else {
                            sessionStorage.removeItem('zyvra_ref_code');
                            localStorage.removeItem('zyvra_ref_code');
                          }
                        }}
                        placeholder={language === 'hi' ? 'रेफरल कोड (वैकल्पिक)' : 'Referral code (Optional)'}
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        aria-label={language === 'hi' ? 'रद्द करें' : 'Cancel'}
                        onClick={() => { setShowReferralInput(false); setRefCode(''); }}
                        className="text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowReferralInput(true)}
                      className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 inline-flex items-center gap-1 min-h-[44px]"
                    >
                      <Gift size={12} /> {language === 'hi' ? '+ रेफरल कोड है?' : '+ Have a referral code?'}
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="zyvra-cta-shimmer w-full min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-sm font-bold flex items-center justify-center gap-2 transition shadow-lg shadow-indigo-600/25 disabled:opacity-50"
                  >
                    {busy ? (
                      <span className="inline-flex items-center gap-2">
                        <Loader2 size={16} className="animate-spin" />
                        {language === 'hi' ? 'कृपया प्रतीक्षा करें…' : 'Please wait…'}
                      </span>
                    ) : (
                      <span>{language === 'hi' ? 'खाता बनाएँ' : 'Create Account'}</span>
                    )}
                  </button>
                </form>
              )}

              {/* 3. PASSWORD RECOVERY FORM */}
              {mode === 'recovery' && (
                <form onSubmit={handleSendOtp} className="space-y-3">
                  <input
                    ref={emailInputRef}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/45 transition"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    placeholder={language === 'hi' ? 'पंजीकृत ईमेल' : 'Registered email'}
                    autoComplete="email"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="zyvra-cta-shimmer w-full min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-sm font-bold flex items-center justify-center gap-2 transition shadow-lg shadow-indigo-600/25 disabled:opacity-50"
                  >
                    {busy ? (
                      <span className="inline-flex items-center gap-2">
                        <Loader2 size={16} className="animate-spin" />
                        {language === 'hi' ? 'भेजा जा रहा है…' : 'Sending…'}
                      </span>
                    ) : (
                      <span>{language === 'hi' ? 'रीसेट कोड भेजें' : 'Send Reset Code'}</span>
                    )}
                  </button>
                </form>
              )}

              {/* 4. PASSWORDLESS OTP LOGIN FORM */}
              {mode === 'otp' && (
                <form onSubmit={handleSendOtp} className="space-y-3">
                  <input
                    ref={emailInputRef}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-950/85 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/45 transition"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    placeholder={language === 'hi' ? 'ईमेल पता' : 'Email address'}
                    autoComplete="email"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="zyvra-cta-shimmer w-full min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-sm font-bold flex items-center justify-center gap-2 transition shadow-lg shadow-indigo-600/25 disabled:opacity-50"
                  >
                    {busy ? (
                      <span className="inline-flex items-center gap-2">
                        <Loader2 size={16} className="animate-spin" />
                        {language === 'hi' ? 'भेजा जा रहा है…' : 'Sending…'}
                      </span>
                    ) : (
                      <span>{language === 'hi' ? '6-अंकों का OTP भेजें' : 'Send 6-Digit OTP'}</span>
                    )}
                  </button>
                </form>
              )}
            </>
          )}

          {message && (
            <div className="mt-3 p-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>{message}</span>
            </div>
          )}
          {error && (
            <div className="mt-3 p-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold">
              {error}
            </div>
          )}

          {step === 'form' && (
            <>
              <div className="flex items-center gap-3 my-4">
                <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                <span className="text-xs text-slate-400 dark:text-slate-500">
                  {language === 'hi' ? 'या' : 'or'}
                </span>
                <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
              </div>

              <button
                type="button"
                onClick={handleGoogleAuth}
                disabled={busy}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-950/60 hover:bg-slate-50 dark:hover:bg-slate-800/80 active:scale-[0.98] text-slate-800 dark:text-slate-100 text-xs font-bold flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                <span className="google-g" aria-hidden="true">G</span>
                <span>{language === 'hi' ? 'Google से जारी रखें' : 'Continue with Google'}</span>
              </button>

              {guestDemoEnabled && (
                <button
                  type="button"
                  onClick={guestEntry}
                  className="w-full mt-2 py-2 min-h-[44px] text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition"
                >
                  {language === 'hi' ? 'अतिथि के रूप में देखें →' : 'Continue as guest →'}
                </button>
              )}
            </>
          )}
        </section>
      </div>

      {/* Ultra-Minimal Footer */}
      <footer className="relative z-10 text-center text-xs text-slate-500 dark:text-slate-500 flex items-center justify-center gap-2">
        <Link to="/privacy" className="hover:underline min-h-[44px] min-w-[44px] inline-flex items-center justify-center px-2">
          {language === 'hi' ? 'गोपनीयता' : 'Privacy'}
        </Link>
        <span>·</span>
        <Link to="/terms" className="hover:underline min-h-[44px] min-w-[44px] inline-flex items-center justify-center px-2">
          {language === 'hi' ? 'नियम' : 'Terms'}
        </Link>
      </footer>

      {/* Device Conflict / 2-Device Limit Warning Modal */}
      {deviceConflictModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overscroll-contain animate-in fade-in"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !takeoverBusy) {
              setDeviceConflictModal(false);
              setTakeoverError('');
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="device-limit-title"
            className="w-full max-w-md dark:bg-slate-900 bg-white border dark:border-amber-500/40 border-amber-300 rounded-3xl p-6 shadow-2xl text-center space-y-4 overscroll-contain animate-in zoom-in-95"
          >
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto border border-amber-500/30">
              <Smartphone size={22} />
            </div>
            <div className="space-y-1">
              <h3 id="device-limit-title" className="text-slate-900 dark:text-white font-bold text-base">
                {language === 'hi' ? '2-डिवाइस सीमा पूर्ण हुई' : '2-Device Limit Reached'}
              </h3>
              <p className="text-slate-600 dark:text-slate-300 text-xs leading-relaxed">
                {language === 'hi'
                  ? 'आपका Zyvra खाता पहले से 2 डिवाइस पर सक्रिय है। आप अपने डिवाइस मैनेज कर सकते हैं (सभी अन्य डिवाइस से लॉगआउट) या केवल सबसे पुराने डिवाइस को बदल सकते हैं।'
                  : 'Your Zyvra account is already active on 2 devices. Choose whether to manage devices (sign out all other devices) or replace only your oldest session.'}
              </p>
            </div>

            {takeoverError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold text-left">
                {takeoverError}
              </div>
            )}

            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={() => handleForceTakeoverLogin('manage')}
                disabled={takeoverBusy}
                className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs shadow-lg active:scale-95 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 min-h-[44px] cursor-pointer"
              >
                {takeoverBusy ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="animate-spin" size={16} />
                    <span>{language === 'hi' ? 'प्रोसेस हो रहा है...' : 'Updating devices...'}</span>
                  </span>
                ) : (
                  <span>
                    {language === 'hi'
                      ? 'डिवाइस मैनेज करें (सभी अन्य से लॉगआउट)'
                      : 'Manage Devices (Sign Out All Other Devices)'}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => handleForceTakeoverLogin('oldest')}
                disabled={takeoverBusy}
                className="w-full py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-sm active:scale-95 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 min-h-[44px] cursor-pointer"
              >
                <span>
                  {language === 'hi'
                    ? 'केवल सबसे पुराना डिवाइस बदलें'
                    : 'Replace Oldest Device Only'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDeviceConflictModal(false);
                  setTakeoverError('');
                }}
                disabled={takeoverBusy}
                className="w-full py-2.5 rounded-2xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold transition-colors min-h-[44px] cursor-pointer"
              >
                {language === 'hi' ? 'रद्द करें (Cancel)' : 'Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
