import type { Metadata, Viewport } from 'next';
import { Bricolage_Grotesque } from 'next/font/google';
import './globals.css';

const font = Bricolage_Grotesque({ subsets: ['latin'], variable: '--font', display: 'swap' });

export const metadata: Metadata = { title: 'Email Cleanser', description: 'Sort your Gmail with labels. Never deletes anything.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#eef1e6' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={font.variable}>{children}</body>
    </html>
  );
}
