export default function BrandLogo({
  size = 'md',
  markOnly = false,
  imageSrc = '/logo-192.png',
  className = '',
  wordmarkClassName = ''
}) {
  const isLarge = size === 'lg';
  const markSizeClass = isLarge ? 'w-14 h-14' : 'w-7 h-7 sm:w-8 sm:h-8';
  const textClass = isLarge ? 'text-2xl' : 'text-base sm:text-lg';

  return (
    <span className={`inline-flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap ${className}`}>
      <img
        src={imageSrc}
        alt="ZYVRA"
        width={isLarge ? 56 : 32}
        height={isLarge ? 56 : 32}
        className={`${markSizeClass} object-contain shrink-0`}
      />
      {!markOnly && (
        <span className={`${textClass} font-semibold tracking-normal leading-none whitespace-nowrap shrink-0 text-slate-900 dark:text-white ${wordmarkClassName}`}>
          ZYVRA
        </span>
      )}
    </span>
  );
}
