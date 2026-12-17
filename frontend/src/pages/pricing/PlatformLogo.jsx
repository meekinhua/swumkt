import React, { useState } from 'react';

// Crisp, 100%-offline brand marks for every built-in sales platform + custom logo_url support
// for newly added platforms (zero external hotlink failures inside TikTok/LINE/FB webviews, zero emojis).

const ICON_RENDERERS = {
  tiktok_shop: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#09090B" stroke="#352F29" strokeWidth="1" />
      <path d="M19.5 7.5c.6 2.1 2.1 3.6 4.2 4v3a7.2 7.2 0 0 1-4.2-1.4v6.2a5.7 5.7 0 1 1-5-5.7v3.1a2.6 2.6 0 1 0 1.9 2.5V7.5h3.1Z" fill="#25F4EE" transform="translate(-0.7, -0.6)" />
      <path d="M19.5 7.5c.6 2.1 2.1 3.6 4.2 4v3a7.2 7.2 0 0 1-4.2-1.4v6.2a5.7 5.7 0 1 1-5-5.7v3.1a2.6 2.6 0 1 0 1.9 2.5V7.5h3.1Z" fill="#FE2C55" transform="translate(0.7, 0.6)" />
      <path d="M19.5 7.5c.6 2.1 2.1 3.6 4.2 4v3a7.2 7.2 0 0 1-4.2-1.4v6.2a5.7 5.7 0 1 1-5-5.7v3.1a2.6 2.6 0 1 0 1.9 2.5V7.5h3.1Z" fill="#FFFFFF" />
    </svg>
  ),
  shopee: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#EE4D2D" />
      <path d="M12.2 10.6V9.8a3.8 3.8 0 0 1 7.6 0v.8" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
      <path d="M8.5 11.2h15l-1 13.1a1.5 1.5 0 0 1-1.5 1.4H11a1.5 1.5 0 0 1-1.5-1.4l-1-13.1Z" fill="#FFFFFF" />
      <text x="16" y="21.5" textAnchor="middle" fill="#EE4D2D" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="11">S</text>
    </svg>
  ),
  lazada: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#0F146D" />
      <path d="M16 24.5 7.5 16.4c-1.8-1.7-1.6-4.7.4-6.2 1.8-1.3 4.3-1 5.7.6L16 13.4l2.4-2.6c1.4-1.6 3.9-1.9 5.7-.6 2 1.5 2.2 4.5.4 6.2L16 24.5Z" fill="#F57224" />
      <path d="M16 24.5V13.4l2.4-2.6c1.4-1.6 3.9-1.9 5.7-.6 2 1.5 2.2 4.5.4 6.2L16 24.5Z" fill="#FF007F" opacity="0.88" />
    </svg>
  ),
  own_page: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#FACC15" />
      <path d="M8 12.5 9.6 8h12.8l1.6 4.5a2.3 2.3 0 0 1-4.2 1.2 2.3 2.3 0 0 1-3.8 0 2.3 2.3 0 0 1-3.8 0A2.3 2.3 0 0 1 8 12.5Z" fill="#12100E" />
      <path d="M9.8 16.5v7.2h12.4v-7.2h-2v5.2h-3.2v-3.8h-2v3.8H11.8v-5.2h-2Z" fill="#12100E" />
    </svg>
  ),
  grabfood: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#00B14F" />
      <text x="16" y="19.8" textAnchor="middle" fill="#FFFFFF" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="10.2" letterSpacing="-0.02em">Grab</text>
    </svg>
  ),
  lineman: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#06C755" />
      <path d="M16 7.5c-4.9 0-8.8 3.2-8.8 7.1 0 3.5 3.1 6.4 7.3 7l-.4 2.7 3.6-2.4c4-.5 7.1-3.5 7.1-7.3 0-3.9-3.9-7.1-8.8-7.1Z" fill="#FFFFFF" />
      <text x="16" y="17.2" textAnchor="middle" fill="#06C755" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="8">LM</text>
    </svg>
  ),
  shopeefood: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#EE4D2D" />
      <path d="M12.2 10.2v-.6a3.8 3.8 0 0 1 7.6 0v.6" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
      <path d="M8.6 10.8h14.8l-1 13.4a1.4 1.4 0 0 1-1.4 1.3H11a1.4 1.4 0 0 1-1.4-1.3l-1-13.4Z" fill="#FFFFFF" />
      <text x="16" y="21" textAnchor="middle" fill="#EE4D2D" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="9.2">SF</text>
    </svg>
  ),
  robinhood: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#7B2CBF" />
      <circle cx="16" cy="16" r="8.2" stroke="#FFFFFF" strokeWidth="2" />
      <text x="16" y="20" textAnchor="middle" fill="#FFFFFF" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="11.5">R</text>
    </svg>
  ),
  seven_eleven: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#FFFFFF" />
      <rect x="3" y="4" width="26" height="5" rx="1.5" fill="#F58220" />
      <rect x="3" y="23" width="26" height="5" rx="1.5" fill="#E1251B" />
      <text x="16" y="21" textAnchor="middle" fill="#008060" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="14">7</text>
    </svg>
  ),
  cj_more: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#065F46" />
      <rect x="3" y="3" width="26" height="26" rx="6" stroke="#FACC15" strokeWidth="1.5" />
      <text x="16" y="20.5" textAnchor="middle" fill="#FACC15" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="12">CJ</text>
    </svg>
  ),
  lotuss: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#00A79D" />
      <circle cx="16" cy="16" r="9.5" fill="#FACC15" opacity="0.2" />
      <text x="16" y="21" textAnchor="middle" fill="#FFFFFF" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="14">L</text>
    </svg>
  ),
  big_c: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#65A30D" />
      <rect x="4" y="21" width="24" height="5" rx="2" fill="#E1251B" />
      <text x="16" y="18.5" textAnchor="middle" fill="#FEF08A" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="10.5">BigC</text>
    </svg>
  ),
  makro: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#E31837" />
      <text x="16" y="19.5" textAnchor="middle" fill="#FFFFFF" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="8.8">makro</text>
    </svg>
  ),
  go_wholesale: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#E11D48" />
      <text x="16" y="20.5" textAnchor="middle" fill="#FFFFFF" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="12.5">GO</text>
    </svg>
  ),
  tops: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#DC2626" />
      <text x="16" y="19.5" textAnchor="middle" fill="#FFFFFF" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="9.5">Tops</text>
    </svg>
  ),
  gourmet_market: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#18181B" stroke="#D97706" strokeWidth="1.4" />
      <text x="16" y="20" textAnchor="middle" fill="#FACC15" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="11">GM</text>
    </svg>
  ),
  watsons_beautrium: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#0D9488" />
      <text x="16" y="20.5" textAnchor="middle" fill="#FFFFFF" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="13">W</text>
    </svg>
  ),
  department_store: (size) => (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#292524" stroke="#FACC15" strokeWidth="1.2" />
      <path d="M8 24V11l8-4 8 4v13H8Z" stroke="#FACC15" strokeWidth="2" strokeLinejoin="round" />
      <path d="M13 24v-5h6v5M12 13h2M18 13h2M12 16.5h2M18 16.5h2" stroke="#FAFAF9" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  ),
};

export default function PlatformLogo({ platform, size = 32 }) {
  const [imgErr, setImgErr] = useState(false);
  const pid = platform?.id || '';
  const px = Number(size) || 32;

  if (platform?.logo_url && !imgErr) {
    return (
      <img
        src={platform.logo_url}
        alt={platform.short_name || platform.name || pid}
        width={px}
        height={px}
        onError={() => setImgErr(true)}
        data-testid={`platform-logo-${pid}`}
        style={{
          width: px,
          height: px,
          borderRadius: Math.max(6, Math.round(px * 0.25)),
          objectFit: 'contain',
          background: '#FAFAF9',
          padding: 2,
          flexShrink: 0,
          display: 'inline-block',
        }}
      />
    );
  }

  const renderer = ICON_RENDERERS[pid];
  if (renderer) {
    return (
      <span
        data-testid={`platform-logo-${pid}`}
        style={{ width: px, height: px, display: 'inline-flex', flexShrink: 0, lineHeight: 0 }}
      >
        {renderer(px)}
      </span>
    );
  }

  // Fallback monogram for newly added custom platforms without a logo_url
  const bg = platform?.brand_color || '#FACC15';
  const initials = String(platform?.short_name || platform?.name || pid || 'CH').slice(0, 2).toUpperCase();
  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 32 32"
      data-testid={`platform-logo-${pid}`}
      style={{ flexShrink: 0, display: 'inline-block' }}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill={bg} />
      <text x="16" y="20" textAnchor="middle" fill="#12100E" fontFamily="Kanit, Prompt, sans-serif" fontWeight="800" fontSize="12">
        {initials}
      </text>
    </svg>
  );
}
