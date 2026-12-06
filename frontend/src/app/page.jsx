import LandingPage from '@/features/landing/LandingPage';

export const metadata = {
  title: { absolute: 'TX EVENTS — فعالياتك كلها في مكان واحد · Every event, in one place' },
  description: 'TX EVENTS: an app for attendees to discover, book and enter events, and a console for organizers to run them. بالعربية والإنجليزية.',
};

// The landing page is the front door: it sends people on to /login or /register (and to /dashboard when already signed in).
export default function Home() {
  return <LandingPage />;
}
