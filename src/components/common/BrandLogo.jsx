export default function BrandLogo({
  size = 'md',
  markOnly = false,
  imageSrc = '/logo-192.png',
  className = '',
  wordmarkClassName = ''
}) {
  const isLarge = size === 'lg';
  const markSizeClass = isLarge ? 'w-14 h-14 rounded-2xl' : 'w-8 h-8 rounded-xl';
  const textClass = isLarge ? 'text-2xl' : 'text-lg';

  return (
    <span className={`inline-flex items-center gap-2.5 shrink-0 ${className}`}>
      <img
        src={imageSrc}
        alt="ZYVRA"
        width={isLarge ? 56 : 32}
        height={isLarge ? 56 : 32}
        className={`${markSizeClass} object-contain shrink-0 border border-slate-200/80 bg-white/90 shadow-xs dark:border-white/25 dark:bg-slate-800/90 dark:ring-1 dark:ring-white/15`}
      />
      {!markOnly && (
        <span className={`${textClass} font-semibold tracking-normal leading-none text-slate-900 dark:text-white ${wordmarkClassName}`}>
          ZYVRA
        </span>
      )}
    </span>
  );
}
