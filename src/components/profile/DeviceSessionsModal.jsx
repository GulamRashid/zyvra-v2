import { Smartphone, X } from 'lucide-react';
import useModalBack from '../../hooks/useModalBack';

export default function DeviceSessionsModal({
  isOpen,
  isHindi,
  busy,
  onClose,
  onConfirmSignOutOthers,
}) {
  useModalBack(isOpen, onClose, 'device-sessions');

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="device-sessions-title"
      onClick={() => !busy && onClose()}
    >
      <div
        role="presentation"
        className="w-full max-w-md rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-700 border-slate-200 p-5 sm:p-6 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 flex items-center justify-center shrink-0">
              <Smartphone size={18} />
            </div>
            <div>
              <h3 id="device-sessions-title" className="text-sm sm:text-base font-black dark:text-white text-slate-900">
                {isHindi ? 'अन्य डिवाइस से लॉग आउट करें?' : 'Sign Out Other Devices?'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isHindi ? 'सुरक्षित 2-डिवाइस सीमा' : '2-Device Account Security'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={isHindi ? 'बंद करें' : 'Close dialog'}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <p
          lang={isHindi ? 'hi' : 'en'}
          className={`text-xs sm:text-sm text-slate-600 dark:text-slate-300 ${isHindi ? 'leading-[1.75]' : 'leading-relaxed'}`}
        >
          {isHindi
            ? 'इससे आपके वर्तमान डिवाइस को छोड़कर अन्य सभी साइन-इन किए गए फ़ोन या ब्राउज़र से सत्र समाप्त हो जाएगा। आप अधिकतम 2 डिवाइस पर एक साथ पढ़ाई कर सकते हैं।'
            : 'This will end active sessions on all other browsers and phones except this device. You can stay signed in on up to 2 devices at a time.'}
        </p>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] min-w-[100px] px-4 py-2 rounded-xl border dark:border-slate-700 border-slate-300 text-xs font-bold dark:text-slate-300 text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-[0.98] transition-all"
          >
            {isHindi ? 'रद्द करें' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={onConfirmSignOutOthers}
            disabled={busy}
            className="min-h-[44px] min-w-[116px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold active:scale-[0.98] transition-all disabled:opacity-50"
          >
            {busy ? (isHindi ? 'हटा रहे हैं...' : 'Signing out...') : (isHindi ? 'पुष्टि करें' : 'Confirm Sign Out')}
          </button>
        </div>
      </div>
    </div>
  );
}
