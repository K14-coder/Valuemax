// The Valuemize Agent Studio mark: a two-tone V whose value blade breaks out of the badge.
// The blade is white inside the badge and badge-coloured outside it, so the tip reads on light and
// dark grounds alike. `inverse` is the white badge for green grounds.

export function LogoMark({ className, inverse = false, id = "vmx-badge" }: { className?: string; inverse?: boolean; id?: string }) {
  const badge = inverse ? "#ffffff" : "#12935a";
  return (
    <svg viewBox="0 0 72 72" className={className} role="img" aria-label="Valuemize Agent Studio">
      <defs>
        <clipPath id={id}>
          <rect x="0" y="8" width="64" height="64" rx="18" />
        </clipPath>
      </defs>
      <rect x="0" y="8" width="64" height="64" rx="18" fill={badge} />
      <polygon points="58,2 69,2 34,58 25,58" fill={badge} />
      <g clipPath={`url(#${id})`}>
        <polygon points="10,24 20,24 34,58 25,58" fill={inverse ? "#12935a" : "#86e3b6"} fillOpacity={inverse ? 0.42 : 1} />
        <polygon points="58,2 69,2 34,58 25,58" fill={inverse ? "#12935a" : "#ffffff"} />
      </g>
    </svg>
  );
}

/** Mark + wordmark; `dark` for the charcoal sidebar. */
export function Logo({ dark = false, subtitle }: { dark?: boolean; subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark className="-mt-1 h-9 w-9 shrink-0" id={dark ? "vmx-badge-side" : "vmx-badge-page"} />
      <div>
        <div className={`text-[16px] font-bold leading-[1.1] tracking-tight ${dark ? "text-white" : "text-ink"}`}>
          Valuemize
          <span className={`block ${dark ? "text-emerald-300" : "text-brand"}`}>Agent Studio</span>
        </div>
        {subtitle && <div className={`text-[11px] ${dark ? "text-white/50" : "text-muted"}`}>{subtitle}</div>}
      </div>
    </div>
  );
}
