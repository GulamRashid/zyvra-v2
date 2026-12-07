import { ChevronRight, HelpCircle, KeyRound, MessageCircle, Smartphone } from 'lucide-react';

export default function AccountSecuritySection({
  isHindi,
  guest,
  userEmail,
  passwordPanelOpen,
  setPasswordPanelOpen,
  passwordStep,
  setPasswordStep,
  passwordOtp,
  setPasswordOtp,
  newPassword,
  setNewPassword,
  confirmNewPassword,
  setConfirmNewPassword,
  passwordBusy,
  passwordFeedback,
  setPasswordFeedback,
  passwordError,
  setPasswordError,
  requestPasswordOtp,
  saveNewPassword,
  deviceActionBusy,
  deviceFeedback,
  deviceError,
  onOpenDeviceModal,
  onOpenSupportModal,
}) {
  return (
    <section className="space-y-2">
      <div className="px-1 flex items-center justify-between">
        <h3 className="text-xs font-black uppercase tracking-wider dark:text-slate-400 text-slate-500 flex items-center gap-1.5">
          <span>{isHindi ? 'खाता और सुरक्षा' : 'Account & Security'}</span>
        </h3>
        <span className="text-[10px] text-slate-400 font-semibold">
          {isHindi ? 'सुरक्षा व सहायता' : 'Security & Help'}
        </span>
      </div>

      <div className="dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 rounded-2xl divide-y dark:divide-slate-800/80 divide-slate-100 shadow-sm overflow-hidden">
        {/* Password Management */}
        {!guest && (
          <div className="p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center shrink-0">
                  <KeyRound size={18} />
                </div>
                <div className="min-w-0">
                  <span className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 block truncate">
                    {isHindi ? 'पासवर्ड और साइन-इन' : 'Password & Sign-in'}
                  </span>
                  <span
                    lang={isHindi ? 'hi' : 'en'}
                    className={`text-[11px] dark:text-slate-400 text-slate-500 block ${isHindi ? 'leading-[1.75]' : 'leading-snug'}`}
                  >
                    {isHindi
                      ? 'ईमेल ओटीपी से नया पासवर्ड सेट या रीसेट करें'
                      : 'Set or reset your password via email OTP'}
                  </span>
                </div>
              </div>
              {!passwordPanelOpen && (
                <button
                  type="button"
                  onClick={() => {
                    setPasswordPanelOpen(true);
                    setPasswordStep('start');
                    setPasswordError('');
                    setPasswordFeedback('');
                  }}
                  className="min-h-[44px] min-w-[116px] px-3 py-2 rounded-xl border dark:border-slate-700 border-slate-300 hover:border-indigo-400 text-xs font-bold dark:text-slate-200 text-slate-700 shrink-0 flex items-center justify-center transition-all active:scale-[0.98]"
                >
                  {isHindi ? 'सेट / रीसेट' : 'Set / Reset'}
                </button>
              )}
            </div>

            {passwordPanelOpen && (
              <div className="mt-3 pt-3 border-t dark:border-slate-800 border-slate-100 space-y-3">
                {passwordStep === 'start' && (
                  <div className="space-y-3">
                    <p
                      lang={isHindi ? 'hi' : 'en'}
                      className={`text-xs dark:text-slate-300 text-slate-600 ${isHindi ? 'leading-[1.75]' : 'leading-relaxed'}`}
                    >
                      {isHindi
                        ? `पासवर्ड सेट करने के लिए हम ${userEmail} पर 6-अंकों का सत्यापन कोड भेजेंगे।`
                        : <>We will send a 6-digit verification code to <strong>{userEmail}</strong> to set your password.</>}
                    </p>
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={requestPasswordOtp}
                        disabled={passwordBusy}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition-all active:scale-[0.98] disabled:opacity-50"
                      >
                        {passwordBusy
                          ? (isHindi ? 'कोड भेजा जा रहा है...' : 'Sending code...')
                          : (isHindi ? 'सत्यापन कोड भेजें' : 'Send Verification Code')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPasswordPanelOpen(false)}
                        className="min-h-[44px] px-3 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 active:scale-[0.98]"
                      >
                        {isHindi ? 'रद्द करें' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                )}

                {passwordStep === 'verify' && (
                  <form onSubmit={saveNewPassword} className="space-y-3 max-w-sm">
                    <div>
                      <label htmlFor="profile-pwd-otp" className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                        {isHindi ? 'ईमेल सत्यापन कोड' : 'Email Verification Code'}
                      </label>
                      <input
                        id="profile-pwd-otp"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={passwordOtp}
                        onChange={(e) => setPasswordOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        required
                        placeholder={isHindi ? '6-अंकों का कोड' : '6-digit code'}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold tracking-widest text-center focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label htmlFor="profile-new-pwd" className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                        {isHindi ? 'नया पासवर्ड (कम से कम 8 अक्षर)' : 'New Password (min 8 characters)'}
                      </label>
                      <input
                        id="profile-new-pwd"
                        type="password"
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        required
                        placeholder={isHindi ? 'नया पासवर्ड' : 'New password'}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label htmlFor="profile-confirm-pwd" className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                        {isHindi ? 'पासवर्ड की पुष्टि करें' : 'Confirm New Password'}
                      </label>
                      <input
                        id="profile-confirm-pwd"
                        type="password"
                        minLength={8}
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        required
                        placeholder={isHindi ? 'पासवर्ड दोहराएं' : 'Confirm password'}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl dark:bg-slate-900 bg-slate-50 border dark:border-slate-700 border-slate-300 text-xs font-bold focus:outline-none focus:border-amber-400"
                      />
                    </div>

                    <div className="flex items-center gap-2 pt-1 flex-wrap">
                      <button
                        type="submit"
                        disabled={passwordBusy}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition-all active:scale-[0.98] disabled:opacity-50"
                      >
                        {passwordBusy
                          ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...')
                          : (isHindi ? 'कोड सत्यापित करें व सहेजें' : 'Verify Code & Save Password')}
                      </button>
                      <button
                        type="button"
                        onClick={requestPasswordOtp}
                        disabled={passwordBusy}
                        className="min-h-[44px] px-3 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                      >
                        {isHindi ? 'कोड पुनः भेजें' : 'Resend Code'}
                      </button>
                    </div>
                  </form>
                )}

                {passwordStep === 'done' && (
                  <div className="space-y-2">
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 font-bold">
                      {isHindi ? 'पासवर्ड सफलतापूर्वक अपडेट हो गया!' : 'Password successfully updated!'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setPasswordPanelOpen(false);
                        setPasswordStep('closed');
                      }}
                      className="min-h-[44px] px-4 py-2 rounded-xl border dark:border-slate-700 border-slate-300 text-xs font-bold active:scale-[0.98]"
                    >
                      {isHindi ? 'बंद करें' : 'Close'}
                    </button>
                  </div>
                )}

                {passwordFeedback && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
                    {passwordFeedback}
                  </div>
                )}
                {passwordError && (
                  <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-400 text-xs font-bold">
                    {passwordError}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Signed-in Devices (Limit 2 devices) */}
        {!guest && (
          <div className="p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                <Smartphone size={18} />
              </div>
              <div className="min-w-0">
                <span className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 block truncate">
                  {isHindi ? 'सुरक्षित डिवाइसेस' : 'Signed-in Devices'}
                </span>
                <span
                  lang={isHindi ? 'hi' : 'en'}
                  className={`text-[11px] dark:text-slate-400 text-slate-500 block ${isHindi ? 'leading-[1.75]' : 'leading-snug'}`}
                >
                  {isHindi
                    ? 'आप अधिकतम 2 डिवाइस पर एक साथ पढ़ाई कर सकते हैं'
                    : 'Study seamlessly on up to 2 signed-in devices'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenDeviceModal}
              disabled={deviceActionBusy}
              className="min-h-[44px] min-w-[116px] px-3 py-2 rounded-xl border dark:border-slate-700 border-slate-300 hover:border-rose-400 text-xs font-bold dark:text-slate-200 text-slate-700 hover:text-rose-600 dark:hover:text-rose-400 shrink-0 flex items-center justify-center transition-all active:scale-[0.98] disabled:opacity-50"
            >
              {isHindi ? 'अन्य डिवाइस हटाएँ' : 'Sign out others'}
            </button>
          </div>
        )}

        {deviceFeedback && (
          <div className="p-3 text-xs font-bold text-emerald-600 dark:text-emerald-400 dark:bg-emerald-950/40 bg-emerald-50 border-t border-emerald-500/20">
            {deviceFeedback}
          </div>
        )}
        {deviceError && (
          <div className="p-3 text-xs font-bold text-rose-600 dark:text-rose-400 dark:bg-rose-950/40 bg-rose-50 border-t border-rose-500/20">
            {deviceError}
          </div>
        )}

        {/* 1. Direct Live AI & Admin Support Chat */}
        <button
          type="button"
          onClick={() => {
            if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
              window.dispatchEvent(new window.CustomEvent('zyvra:open-support-chat'));
            }
          }}
          className="w-full min-h-[56px] flex items-center justify-between gap-3 p-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors active:scale-[0.99] group text-left"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center shrink-0 shadow-xs">
              <MessageCircle size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 truncate">
                  {isHindi ? 'सहायता डेस्क और AI चैट' : 'Help Desk & AI Support Chat'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 shrink-0">
                  {isHindi ? '24×7 सक्रिय' : '24×7 Active'}
                </span>
              </div>
              <span
                lang={isHindi ? 'hi' : 'en'}
                className={`text-[11px] dark:text-slate-400 text-slate-500 block truncate ${isHindi ? 'leading-[1.75]' : 'leading-snug'}`}
              >
                {isHindi
                  ? 'परीक्षा, टेस्ट अनलॉक, पेमेंट या कॉइन सहायता के लिए तुरंत चैट करें'
                  : 'Chat instantly for exam, test unlock, payment, or coin help'}
              </span>
            </div>
          </div>
          <ChevronRight size={16} className="text-slate-400 group-hover:text-indigo-500 group-hover:translate-x-0.5 transition-all shrink-0 ml-1" />
        </button>

        {/* 2. Official Contact & Support Info Modal */}
        <button
          type="button"
          onClick={onOpenSupportModal}
          className="w-full min-h-[56px] flex items-center justify-between gap-3 p-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors active:scale-[0.99] group text-left"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
              <HelpCircle size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 block truncate">
                {isHindi ? 'आधिकारिक सहायता एवं ईमेल' : 'Official Support & Email Desk'}
              </span>
              <span
                lang={isHindi ? 'hi' : 'en'}
                className={`text-[11px] dark:text-slate-400 text-slate-500 block ${isHindi ? 'leading-[1.75]' : 'leading-snug'}`}
              >
                {isHindi
                  ? 'zyvra.education@gmail.com एवं सहायता केंद्र'
                  : 'zyvra.education@gmail.com & Help Center'}
              </span>
            </div>
          </div>
          <ChevronRight size={16} className="text-slate-400 group-hover:text-sky-500 group-hover:translate-x-0.5 transition-all shrink-0 ml-1" />
        </button>
      </div>
    </section>
  );
}
