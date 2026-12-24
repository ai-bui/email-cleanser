import type { MetadataRoute } from 'next';

/** What a phone reads to install the site as a real app, opening full screen with no browser bar. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Email Cleanser',
    short_name: 'Cleanser',
    description: 'Sort your email into tidy labels. Never deletes anything.',
    id: '/',
    start_url: '/',
    display: 'standalone',
    background_color: '#f2f1ea', // the page's own paper color, so opening it doesn't flash
    theme_color: '#0f2a23',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
