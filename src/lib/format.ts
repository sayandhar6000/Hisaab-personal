import type { CurrencyCode } from '../shared/types.ts';

const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
};

export function getCurrencySymbol(currency: CurrencyCode = 'INR'): string {
  return CURRENCY_SYMBOLS[currency] ?? '₹';
}

export function formatMoney(amount: number, currency: CurrencyCode = 'INR'): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? '₹';
  const negative = amount < 0;
  const abs = Math.abs(amount);
  const rounded = Math.round(abs * 100) / 100;
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 0.001;

  const formatted = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rounded);

  return `${negative ? '-' : ''}${symbol}${formatted}`;
}

export function formatSignedMoney(amount: number, currency: CurrencyCode = 'INR'): string {
  if (Math.abs(amount) < 0.005) {
    return formatMoney(0, currency);
  }
  return `${amount > 0 ? '+' : ''}${formatMoney(amount, currency)}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_STYLES = [
  { bg: 'bg-violet-500/15', text: 'text-violet-300', ring: 'border-violet-400/25' },
  { bg: 'bg-sky-500/15', text: 'text-sky-300', ring: 'border-sky-400/25' },
  { bg: 'bg-emerald-500/15', text: 'text-emerald-300', ring: 'border-emerald-400/25' },
  { bg: 'bg-amber-500/15', text: 'text-amber-300', ring: 'border-amber-400/25' },
  { bg: 'bg-rose-500/15', text: 'text-rose-300', ring: 'border-rose-400/25' },
  { bg: 'bg-indigo-500/15', text: 'text-indigo-300', ring: 'border-indigo-400/25' },
  { bg: 'bg-cyan-500/15', text: 'text-cyan-300', ring: 'border-cyan-400/25' },
  { bg: 'bg-fuchsia-500/15', text: 'text-fuchsia-300', ring: 'border-fuchsia-400/25' },
];

export function getAvatarStyle(colorIndex: number) {
  return AVATAR_STYLES[Math.abs(colorIndex) % AVATAR_STYLES.length];
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}
