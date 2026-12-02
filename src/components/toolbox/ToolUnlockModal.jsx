import { useEffect } from 'react';
import { LockKeyhole, Sparkles, X } from 'lucide-react';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import useModalBack from '../../hooks/useModalBack';

export default function ToolUnlockModal({
  title,
  price,
  validityDays,
  comboPrice,
  comboValidityDays,
  coinConfig,
  coinBalance = 0,
  coinBusy = false,
  coinError = '',
  onUnlockWithCoins,
  onBuy,
  onBuyCombo,
  onClose
}) {
  useModalBack(true, onClose, 'tool-unlock');
  const { t, language } = useThemeLanguage();
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm overscroll-contain flex items-center justify-center p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="w-full max-w-sm p-6 rounded-3xl dark:bg-[#0B1120] bg-white border dark:border-slate-700/60 border-slate-300 text-center space-y-4 shadow-xl relative overscroll-contain"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tool-unlock-title"
      >
        <button
          type="button"
          className="absolute top-3 right-3 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          aria-label={t('tbClose')}
          onClick={onClose}
        >
          <X size={18} />
        </button>

        <div className="w-12 h-12 rounded-2xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center text-amber-500 text-xl mx-auto">
          <LockKeyhole size={22} />
        </div>

        <div>
          <div className="text-[10px] uppercase font-bold text-amber-600 dark:text-amber-400 tracking-wider">
            {t('tbPremium')}
          </div>
          <h2 id="tool-unlock-title" className="text-base font-bold dark:text-white text-slate-900 mt-0.5">
            {t('tbUnlockTitle')}: {title}
          </h2>
          <p className="text-xs dark:text-slate-400 text-slate-600 mt-1">
            {t('tbUnlockDescription')}
          </p>
        </div>

        <div className="space-y-2 pt-2">
          {coinConfig?.enabled && typeof onUnlockWithCoins === 'function' && (
            <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-left space-y-2 mb-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-amber-500">
                  🪙 {language === 'hi' ? 'कॉइन्स से अनलॉक करें' : 'Unlock with Coins'}
                </span>
                <span className="font-semibold dark:text-slate-300 text-slate-700 tabular-nums">
                  {language === 'hi' ? 'बैलेंस:' : 'Balance:'} {Number(coinBalance) || 0}
                </span>
              </div>
              {coinError && (
                <p className="text-[11px] text-rose-500 font-medium">{coinError}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {(coinConfig.mode === '24h' || coinConfig.mode === 'both') && (
                  <button
                    type="button"
                    disabled={coinBusy || (Number(coinBalance) || 0) < coinConfig.coins24h}
                    onClick={() => onUnlockWithCoins('24h', coinConfig.coins24h)}
                    className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold transition-colors"
                  >
                    {coinBusy
                      ? (language === 'hi' ? 'अनलॉक हो रहा है...' : 'Unlocking...')
                      : (language === 'hi' ? `24 घंटे पास (${coinConfig.coins24h} कॉइन्स)` : `24h Pass (${coinConfig.coins24h} Coins)`)}
                  </button>
                )}
                {(coinConfig.mode === 'per_use' || coinConfig.mode === 'both') && (
                  <button
                    type="button"
                    disabled={coinBusy || (Number(coinBalance) || 0) < coinConfig.coinsPerUse}
                    onClick={() => onUnlockWithCoins('per_use', coinConfig.coinsPerUse)}
                    className="flex-1 min-h-[44px] px-3 py-2 rounded-xl dark:bg-slate-800 bg-amber-50 hover:bg-amber-100 dark:hover:bg-slate-700 disabled:opacity-50 border border-amber-500/40 dark:text-amber-300 text-amber-800 text-xs font-extrabold transition-colors"
                  >
                    {language === 'hi' ? `1 बार उपयोग (${coinConfig.coinsPerUse} कॉइन्स)` : `1 Use (${coinConfig.coinsPerUse} Coins)`}
                  </button>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm flex items-center justify-center gap-1.5 min-h-[44px] tabular-nums transition-colors"
            onClick={onBuy}
            disabled={!price}
          >
            <span>
              {price
                ? `${t('tbBuyNow')} · ₹${Number(price).toLocaleString(locale)} / ${validityDays || 30} ${t('tbDays')}`
                : t('tbPriceUnavailable')}
            </span>
          </button>

          {comboPrice > 0 && (
            <button
              type="button"
              className="w-full py-2.5 rounded-xl dark:bg-slate-800 bg-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 border dark:border-slate-700 border-slate-300 dark:text-slate-300 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px]"
              onClick={onBuyCombo}
            >
              <Sparkles size={14} className="text-amber-500" />
              <span>
                {t('tbGetAllTools')} · ₹{Number(comboPrice).toLocaleString(locale)} / {comboValidityDays || 30} {t('tbDays')}
              </span>
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
