import type { Metadata, Viewport } from 'next';
import { Fraunces, Instrument_Sans } from 'next/font/google';
import './globals.css';

// A soft serif for headings and a plain sans for everything you tap or read in a list.
const serif = Fraunces({ subsets: ['latin'], variable: '--serif', display: 'swap', axes: ['SOFT', 'WONK', 'opsz'] });
const sans = Instrument_Sans({ subsets: ['latin'], variable: '--sans', display: 'swap' });

export const metadata: Metadata = {
  title: 'Email Cleanser',
  description: 'Sort your email into tidy labels. Never deletes anything.',
  // On an iPhone, this is what makes the home-screen copy open full screen, with the forest running under the clock.
  appleWebApp: { capable: true, title: 'Email Cleanser', statusBarStyle: 'black-translucent' },
};
// The status bar matches the top of the forest, so the masthead runs right up to the edge of the phone.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0f2a23' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${serif.variable} ${sans.variable}`}>{children}</body>
    </html>
  );
}
