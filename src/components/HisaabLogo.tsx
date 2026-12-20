export function HisaabLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width={compact ? 24 : 26}
        height={compact ? 24 : 26}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="26"
          height="26"
          rx="7"
          fill="#101524"
          stroke="url(#hisaab_border)"
          strokeWidth="1.2"
        />
        {/* Clean split-balance mark: two ledger bars joined by a razor diagonal cut */}
        <path
          d="M8.5 7.5V20.5"
          stroke="#EEF1F7"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M19.5 7.5V20.5"
          stroke="url(#hisaab_stroke)"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M8.5 15.8L19.5 12.2"
          stroke="url(#hisaab_stroke)"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient
            id="hisaab_stroke"
            x1="8.5"
            y1="7.5"
            x2="20"
            y2="20.5"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#8B7CFF" />
            <stop offset="1" stopColor="#4D8DFF" />
          </linearGradient>
          <linearGradient
            id="hisaab_border"
            x1="1"
            y1="1"
            x2="27"
            y2="27"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="rgba(139,124,255,0.55)" />
            <stop offset="1" stopColor="rgba(77,141,255,0.22)" />
          </linearGradient>
        </defs>
      </svg>
      <span className="font-display text-[17px] font-bold tracking-[0.06em] text-[#eef1f7]">
        HISAAB
      </span>
    </div>
  );
}
