// Small line icons for the tab bar and buttons. They take their color from the text around them.
const base = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const MailIcon = () => (
  <svg {...base}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7.5 12 13l8-5.5" /></svg>
);
/** Three stacked piles, for the screen where mail is grouped. */
export const CategoriesIcon = () => (
  <svg {...base}><path d="M12 3.5 3.5 8 12 12.5 20.5 8 12 3.5Z" /><path d="m3.5 12 8.5 4.5 8.5-4.5" /><path d="m3.5 16 8.5 4.5 8.5-4.5" /></svg>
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
export const CheckIcon = ({ size = 18 }: { size?: number }) => (
  <svg {...base} width={size} height={size} strokeWidth={2.6}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
export const PencilIcon = () => (
  <svg {...base} width={18} height={18}><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>
);
export const PlusIcon = () => (
  <svg {...base} width={18} height={18} strokeWidth={2.2}><path d="M12 5v14M5 12h14" /></svg>
);
export const ArrowIcon = () => (
  <svg {...base} width={18} height={18} strokeWidth={2.2}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);
export const BackIcon = () => (
  <svg {...base} width={18} height={18} strokeWidth={2.2}><path d="M15 5l-7 7 7 7" /></svg>
);
export const ChevronIcon = () => (
  <svg {...base} width={16} height={16} strokeWidth={2}><path d="m9 5 7 7-7 7" /></svg>
);
/** Two chevrons stacked: pointing apart to open every row, pointing together to close them. */
export const FoldIcon = ({ open }: { open: boolean }) => (
  <svg {...base} width={18} height={18} strokeWidth={2}>{open ? <path d="m7 4 5 5 5-5M7 20l5-5 5 5" /> : <path d="m7 9 5-5 5 5M7 15l5 5 5-5" />}</svg>
);
export const ShieldIcon = () => (
  <svg {...base} width={20} height={20}><path d="M12 3 5 6v5.5c0 4.3 3 7.7 7 9.5 4-1.8 7-5.2 7-9.5V6l-7-3Z" /><path d="m9 12 2.2 2.2L15.5 10" /></svg>
);
export const UndoIcon = () => (
  <svg {...base} width={20} height={20}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
);
export const BoxIcon = () => (
  <svg {...base} width={18} height={18}><path d="M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8Z" /><path d="M3 4h18v4H3z" /><path d="M10 12h4" /></svg>
);
export const InfoIcon = () => (
  <svg {...base}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.2" /><circle cx="12" cy="7.9" r="0.6" fill="currentColor" /></svg>
);
