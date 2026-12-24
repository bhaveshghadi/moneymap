import type { MetadataRoute } from 'next';

/** "Add to Home Screen": opens full screen with its own icon (served as /manifest.webmanifest). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'MoneyMap',
    short_name: 'MoneyMap',
    description: 'Self-hosted personal expense tracker.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#EEEDFC',
    theme_color: '#FFFFFF',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
