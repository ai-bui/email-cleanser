// Small line icons for the tab bar and buttons. They take their color from the text around them.
const base = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const MailIcon = () => (
  <svg {...base}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7.5 12 13l8-5.5" /></svg>
);
export const ScanIcon = () => (
  <svg {...base}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /><path d="M11 8v6M8 11h6" /></svg>
);
export const TagIcon = () => (
  <svg {...base}><path d="M3.5 12.2V5a1.5 1.5 0 0 1 1.5-1.5h7.2a1.5 1.5 0 0 1 1.06.44l7.3 7.3a1.5 1.5 0 0 1 0 2.12l-6.7 6.7a1.5 1.5 0 0 1-2.12 0l-7.3-7.3a1.5 1.5 0 0 1-.44-1.06Z" /><circle cx="8.2" cy="8.2" r="1.2" /></svg>
);
export const SearchIcon = () => (
  <svg {...base} width={20} height={20}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
);
export const CloseIcon = () => (
  <svg {...base} width={20} height={20}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const CheckIcon = () => (
  <svg {...base} width={18} height={18} strokeWidth={3}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
export const PencilIcon = () => (
  <svg {...base} width={18} height={18}><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>
);
