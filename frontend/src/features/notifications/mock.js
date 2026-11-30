// Demo data copied from the Figma frames NT-01 … NT-03 (Future Founders Summit 2026).
export const STATUS_TONE = { Sent: 'success', Scheduled: 'info', Sending: 'warning', Draft: 'neutral', Active: 'success', 'Needs attention': 'error', Cancelled: 'neutral' };

export const messagesMock = [
  { id: 'n1', kind: 'announcement', title: 'Day 2 doors open at 08:30', channel: 'Push + email', audience: 'All attendees · consented', recipients: 2040, status: 'Sent', delivered: 97, when: '12 Mar 20:00' },
  { id: 'n2', kind: 'announcement', title: 'Investor lounge reminder', channel: 'Push', audience: 'Pass: Investor', recipients: 62, status: 'Sent', delivered: 100, when: '12 Mar 13:00' },
  { id: 'n3', kind: 'announcement', title: 'Workshop seats available', channel: 'Email', audience: 'Pass: Engage, Business', recipients: 350, status: 'Scheduled', delivered: null, when: '13 Mar 09:00' },
  { id: 'n4', kind: 'announcement', title: 'Parking update', channel: 'Push', audience: 'All attendees', recipients: 2040, status: 'Sending', delivered: 61, when: 'now' },
  { id: 'n5', kind: 'announcement', title: 'Survey invite', channel: 'Email', audience: 'Segment: Marketing consent', recipients: 1320, status: 'Draft', delivered: null, when: '—' },
  { id: 'a1', kind: 'automatic', title: 'Ticket confirmation', channel: 'Email', audience: 'Buyer · on order paid', recipients: 2105, status: 'Active', delivered: 99, when: 'automatic' },
  { id: 'a2', kind: 'automatic', title: 'Meeting request received', channel: 'Push', audience: 'Invitee · on request', recipients: 412, status: 'Active', delivered: 98, when: 'automatic' },
  { id: 'a3', kind: 'automatic', title: 'Agenda change', channel: 'Push + email', audience: 'Saved-session attendees', recipients: 188, status: 'Active', delivered: 96, when: 'automatic' },
  { id: 'i1', kind: 'issue', title: 'Day 2 doors open at 08:30', channel: 'Push + email', audience: '22 failed · 12 queued', recipients: 34, status: 'Needs attention', delivered: 0, when: '12 Mar 20:00' },
];

export const deliveryMock = {
  n1: { title: 'Day 2 doors open at 08:30', meta: 'Sent 12 Mar 20:00 · Push + email · 2,040 recipients', status: 'Sent', delivered: '1,979', queued: '12', failed: '22', suppressed: '27', channels: [{ channel: 'Push', sent: '1,820', delivered: '1,780', failed: '14', suppressed: '26' }, { channel: 'Email', sent: '220', delivered: '199', failed: '8', suppressed: '1' }] },
  n2: { title: 'Investor lounge reminder', meta: 'Sent 12 Mar 13:00 · Push · 62 recipients', status: 'Sent', delivered: '62', queued: '0', failed: '0', suppressed: '0', channels: [{ channel: 'Push', sent: '62', delivered: '62', failed: '0', suppressed: '0' }] },
  n4: { title: 'Parking update', meta: 'Sending since now · Push · 2,040 recipients', status: 'Sending', delivered: '1,244', queued: '780', failed: '10', suppressed: '6', channels: [{ channel: 'Push', sent: '2,040', delivered: '1,244', failed: '10', suppressed: '6' }] },
};

export const AUDIENCE_PASSES = ['All pass types', 'Engage', 'Business', 'Investor', 'Speaker'];
export const AUDIENCE_SEGMENTS = ['All attendees', 'Marketing consent', 'Checked in', 'Not yet checked in'];
