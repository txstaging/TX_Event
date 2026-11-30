// Demo accounts for mock mode (Figma AU-L1…L7 copy).
export const DEMO_EMAIL = 'sara@txevents.example';
export const DEMO_PASSWORD = 'Demo-Passw0rd!';
export const DISABLED_EMAIL = 'disabled@txevents.example';

export const demoUser = { id: 'usr-sara', name: 'Sara Mahmoud', role: 'Organizer owner', email: DEMO_EMAIL };

export const choices = [
  { id: 'evt-ffs-2026', event: 'Future Founders Summit 2026', org: 'Transformix Events', role: 'Organizer owner', status: 'Open', initials: 'TE' },
  { id: 'evt-cairo-ai-2026', event: 'Cairo AI Week 2026', org: 'Transformix Events', role: 'Organizer owner', status: 'Draft', initials: 'TE' },
  { id: 'evt-nile-expo-2026', event: 'Nile Expo 2026', org: 'Nile Expo Co.', role: 'Registration / finance', status: 'Published', initials: 'NE' },
];

export const invite = {
  firstName: 'Lina', initials: 'SM', role: 'Registration / finance', event: 'Future Founders Summit 2026', org: 'Transformix Events', email: 'lina.adel@txevents.example',
};
