interface CountdownRingProps {
  remainingSeconds: number;
  progress: number;
  isPaused?: boolean;
  size?: 'md' | 'lg';
}

export function CountdownRing({
  remainingSeconds,
  progress,
  isPaused = false,
  size = 'md',
}: CountdownRingProps) {
  const isUrgent = remainingSeconds > 0 && remainingSeconds <= 5 && !isPaused;
  const dim = size === 'lg' ? 112 : 84;
  const stroke = size === 'lg' ? 8 : 6;
  const radius = (dim - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - Math.min(1, Math.max(0, progress)));

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: dim, height: dim }}>
      {isUrgent && (
        <span className="absolute inset-0 rounded-full border-2 border-[#FF69AF] animate-pulse-ring" />
      )}
      <svg width={dim} height={dim} className="-rotate-90">
        <circle
          cx={dim / 2}
          cy={dim / 2}
          r={radius}
          fill="transparent"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-[#8DABCF]/20"
        />
        <circle
          cx={dim / 2}
          cy={dim / 2}
          r={radius}
          fill="transparent"
          stroke={isUrgent ? '#FF69AF' : isPaused ? '#F8E9D9' : '#8DABCF'}
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          className="transition-all duration-150"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className={`font-mono font-bold leading-none ${
            size === 'lg' ? 'text-3xl' : 'text-2xl'
          } ${isUrgent ? 'text-[#FF69AF]' : 'text-[#1c2030] dark:text-[#F8E9D9]'}`}
        >
          {remainingSeconds}
        </span>
        <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#8DABCF]">
          {isPaused ? 'Paused' : 'Sec'}
        </span>
      </div>
    </div>
  );
}
