import Providers from './providers';
import '@/styles/tokens.css';
import '@/styles/base.css';

export const metadata = {
  title: { default: 'TX EVENTS — Admin', template: '%s · TX EVENTS' },
  description: 'TX EVENTS organizer admin console',
  icons: { icon: 'data:,' },
};

export const viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="en" dir="ltr">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
