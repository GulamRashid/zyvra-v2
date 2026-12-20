import { ChevronRight, Crown, Edit3, Mail, Phone } from 'lucide-react';

export default function ProfileIdentityCard({
  isHindi,
  avatarUrl,
  profile,
  user,
  displayName,
  accessStatus,
  isPro,
  studentRollId,
  displayEmail,
  targetExamsList,
  onOpenEditProfile,
  onOpenGoalsModal,
}) {
  const maskedEmail = (() => {
    if (!displayEmail) return '';
    const [local, domain] = String(displayEmail).split('@');
    if (!domain) return displayEmail;
    return `${local.slice(0, 2)}${'•'.repeat(Math.max(2, Math.min(5, local.length - 2)))}@${domain}`;
  })();

  const maskedMobile = (() => {
    if (!profile?.mobile) return '';
    const digits = String(profile.mobile).replace(/\D/g, '');
    if (digits.length < 6) return digits;
    return `${digits.slice(0, 2)}${'•'.repeat(Math.max(4, digits.length - 5))}${digits.slice(-3)}`;
  })();

  return (
    <div className="relative z-10 pt-0 sm:pt-2 pb-2 w-full max-w-4xl min-w-0 mx-auto">
      <div className="relative overflow-hidden rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200/90 p-4 sm:p-5 shadow-lg transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            {/* Avatar */}
            <div className="shrink-0">
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-600 p-[2px] shadow-sm">
                <div className="w-full h-full rounded-[14px] dark:bg-[#0B1120] bg-white flex items-center justify-center font-black text-2xl sm:text-3xl text-indigo-500 overflow-hidden">
                  {avatarUrl || profile?.avatar_url ? (
                    <img
                      src={avatarUrl || profile.avatar_url}
                      alt={displayName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span>{displayName.charAt(0).toUpperCase()}</span>
                  )}
                </div>
              </div>
            </div>

            {/* Name, Student ID, Contact */}
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-2xl font-black dark:text-white text-slate-900 tracking-tight truncate">
                  {displayName}
                </h1>
                {accessStatus === 'loading' ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold dark:bg-slate-800 bg-slate-200 text-slate-500">
                    {isHindi ? 'जाँच हो रही है...' : 'Verifying...'}
                  </span>
                ) : isPro ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-400 text-slate-950 shadow-xs">
                    <Crown size={11} className="fill-current" />
                    <span>PRO SCHOLAR</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 dark:text-slate-300 text-slate-700">
                    <span>{isHindi ? 'निःशुल्क सदस्य' : 'Free Aspirant'}</span>
                  </span>
                )}
              </div>

              {/* Student ID Code & Masked Email */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded-md dark:bg-slate-800/80 bg-slate-200/80 text-[11px] font-mono font-bold dark:text-slate-300 text-slate-700">
                  ID: {studentRollId}
                </span>
                {displayEmail && (
                  <span className="flex items-center gap-1 text-[11px] dark:text-slate-400 text-slate-600 font-medium truncate max-w-[190px] sm:max-w-xs">
                    <Mail size={11} className="text-indigo-500 shrink-0" />
                    <span className="truncate">{maskedEmail}</span>
                  </span>
                )}
              </div>

              {/* Masked Mobile or Add Mobile Trigger */}
              <div>
                {profile?.mobile ? (
                  <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 font-bold">
                    <Phone size={12} className="shrink-0" />
                    <span>+91 {maskedMobile}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenEditProfile}
                    className="inline-flex items-center justify-start gap-1.5 min-h-[44px] pr-2 text-left text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-bold"
                  >
                    <Phone size={11} className="shrink-0" />
                    <span>{isHindi ? '+ व्हाट्सऐप / मोबाइल जोड़ें' : '+ Add WhatsApp / Mobile'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Single Consolidated Edit Profile Button */}
          <div className="flex items-center sm:self-center shrink-0">
            <button
              type="button"
              onClick={onOpenEditProfile}
              className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl dark:bg-slate-800 bg-slate-50 border dark:border-slate-700 border-slate-300 hover:border-amber-400 dark:hover:border-amber-400 text-xs font-bold dark:text-white text-slate-800 flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98] transition-all"
            >
              <Edit3 size={14} className="text-amber-500 shrink-0" />
              <span>{isHindi ? 'प्रोफ़ाइल संपादित करें' : 'Edit Profile'}</span>
            </button>
          </div>
        </div>

        {/* Target Exam Banner (Clean 2-row layout, zero dead whitespace) */}
        <div className="mt-4 pt-3 border-t dark:border-slate-800 border-slate-200/80 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-5 h-5 rounded-md bg-indigo-500/10 text-indigo-500 flex items-center justify-center text-xs shrink-0">
                🎯
              </span>
              <span className="text-xs font-bold dark:text-slate-300 text-slate-600 shrink-0">
                {isHindi ? 'लक्ष्य परीक्षा:' : 'Target Exam:'}
              </span>
            </div>

            <button
              type="button"
              onClick={onOpenGoalsModal}
              className="min-h-[44px] px-2.5 -mr-1 rounded-xl text-xs text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 font-bold flex items-center gap-0.5 shrink-0 active:scale-[0.98] transition-all"
            >
              <span>{isHindi ? 'परीक्षा बदलें' : 'Change Exam'}</span>
              <ChevronRight size={14} />
            </button>
          </div>

          {targetExamsList.length > 0 ? (
            <div className="flex items-center gap-1.5 flex-wrap">
              {targetExamsList.slice(0, 3).map((exam) => (
                <span
                  key={exam}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold dark:bg-indigo-950/60 bg-indigo-50 border dark:border-indigo-800/60 border-indigo-200 text-indigo-700 dark:text-indigo-300"
                >
                  {exam}
                </span>
              ))}
              {targetExamsList.length > 3 && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-bold px-1">
                  +{targetExamsList.length - 3} {isHindi ? 'अन्य' : 'more'}
                </span>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold italic block">
              {isHindi ? 'अभी कोई परीक्षा नहीं चुनी गई' : 'No target exam selected yet'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
