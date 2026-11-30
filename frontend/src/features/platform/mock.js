// Demo data for PA-01 / PA-02 (copy from the Figma frames). Mutated in memory by api.js so the UI behaves.
export const organizationsMock = [
  { id: 'org-tx', name: 'Transformix Events', initials: 'TE', owner: 'Karim Adel', events: 4, team: 18, account: 'Active', created: 'Jan 2026' },
  { id: 'org-nile', name: 'Nile Expo Co.', initials: 'NE', owner: 'Hany Samy', events: 1, team: 6, account: 'Active', created: 'Mar 2026' },
  { id: 'org-giza', name: 'Giza Startups', initials: 'GS', owner: 'maha@gizastartups.example', events: 0, team: 0, account: 'Not signed in yet', created: 'Today' },
];

export const platformEventsMock = [
  { id: 'evt-ffs-2026', name: 'Future Founders Summit 2026', org: 'Transformix Events', dates: '12-14 Mar 2026', status: 'Open', visibility: 'Visible' },
  { id: 'evt-cairo-ai-2026', name: 'Cairo AI Week 2026', org: 'Transformix Events', dates: '4-6 Jun 2026', status: 'Published', visibility: 'Visible' },
  { id: 'evt-nile-expo-2026', name: 'Nile Expo 2026', org: 'Nile Expo Co.', dates: '20-22 Apr 2026', status: 'Published', visibility: 'Visible' },
  { id: 'evt-alex-night', name: 'Alex Startup Night', org: 'Giza Startups', dates: '20 Jun 2026', status: 'Published', visibility: 'Hidden' },
  { id: 'evt-investor-riyadh', name: 'Investor Connect Riyadh', org: 'Transformix Events', dates: '6-7 May 2026', status: 'Draft', visibility: 'Not published' },
  { id: 'evt-mena-demo', name: 'MENA Demo Day', org: 'Nile Expo Co.', dates: '2 Jul 2026', status: 'Draft', visibility: 'Not published' },
];
