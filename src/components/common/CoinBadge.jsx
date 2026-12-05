import { Coins } from 'lucide-react';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { Link } from 'react-router-dom';
import AnimatedLottieIcon from './AnimatedLottieIcon';
import coinAnimationData from '../../assets/lottie/coin.json';

export default function CoinBadge({ balance = 0, loading = false }) {
  const { t, language } = useThemeLanguage();
  const isHindi = language === 'hi';
  const safeBalance = Number.isFinite(Number(balance)) ? Number(balance) : 0;
  return (
    <Link
      className="coin-badge h-11 min-h-[44px] min-w-[44px] flex items-center justify-center gap-1.5 px-2.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-600 dark:text-amber-400 text-xs font-semibold hover:border-amber-400 transition-colors shrink-0"
      to="/wallet"
      title={t('coins')}
      aria-label={loading ? (isHindi ? 'कॉइन वॉलेट लोड हो रहा है' : 'Loading coin wallet') : `${safeBalance.toLocaleString()} ${isHindi ? 'कॉइन्स' : 'coins'}`}
    >
      <AnimatedLottieIcon
        animationData={coinAnimationData}
        size={20}
        fallback={<Coins size={16} className="text-amber-500 dark:text-amber-400 shrink-0" />}
      />
      {loading ? (
        <span className="inline-block h-3.5 w-7 rounded bg-amber-400/30 opacity-60" aria-hidden="true" />
      ) : (
        <strong className="text-amber-700 dark:text-amber-300 font-bold tabular-nums">
          {safeBalance.toLocaleString()}
        </strong>
      )}
      {' '}
      <span className="hidden sm:inline text-xs text-amber-700 dark:text-amber-400 font-semibold">
        {isHindi ? 'कॉइन्स' : 'Coins'}
      </span>
    </Link>
  );
}
