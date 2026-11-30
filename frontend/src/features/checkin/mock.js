// Demo data copied from the Figma frames CI-01 … CI-05 (Future Founders Summit 2026, Day 1 live).
export const decisions = {
  admitted: { label: 'Admitted', tone: 'success' },
  duplicate: { label: 'Duplicate', tone: 'warning' },
  wrongZone: { label: 'Wrong zone', tone: 'error' },
  unknown: { label: 'Unknown ticket', tone: 'error' },
  expired: { label: 'Expired', tone: 'error' },
  notEntitled: { label: 'Not entitled', tone: 'error' },
  revoked: { label: 'Revoked', tone: 'error' },
  conflict: { label: 'Offline conflict', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'error' },
  wrongEvent: { label: 'Wrong event', tone: 'error' },
  quotaReached: { label: 'Quota reached', tone: 'warning' },
  notActive: { label: 'Not active', tone: 'error' },
};
/** Denials a supervisor may override (DEC-CK-01). */
export const OVERRIDABLE = new Set(['wrongZone', 'quotaReached', 'duplicate']);

export const overviewMock = {
  updated: '14:32',
  kpis: [
    { key: 'adm', label: 'Admissions', value: '1,284', icon: 'users', tint: 'lime', badge: { tone: 'success', text: '61%' }, hint: 'of 2,105 active tickets' },
    { key: 'scans', label: 'Scans', value: '1,368', icon: 'scan', tint: 'navy', hint: 'online + synced offline' },
    { key: 'denied', label: 'Denied', value: '84', icon: 'x', tint: 'warning', badge: { tone: 'error', text: '6.1%' }, hint: 'see decision codes' },
    { key: 'conf', label: 'Conflicts to review', value: '3', icon: 'wifi', tint: 'purple', badge: { tone: 'warning', text: 'Review' }, hint: 'from 2 devices (CK-006)' },
  ],
  codes: [
    { key: 'admitted', count: 1284, last: '14:31' },
    { key: 'duplicate', count: 41, last: '14:28' },
    { key: 'expired', count: 6, last: '13:50' },
    { key: 'wrongZone', count: 20, last: '14:02' },
    { key: 'revoked', count: 12, last: '14:20' },
    { key: 'conflict', count: 5, last: '12:40' },
  ],
  zones: [
    { zone: 'Main entrance · Z1', admitted: 1140, devices: 6, status: 'Live' },
    { zone: 'Investor lounge', admitted: 62, devices: 1, status: 'Live' },
    { zone: 'Workshop Lab 1', admitted: 18, devices: 1, status: 'Offline' },
    { zone: 'Startup tent', admitted: 64, devices: 2, status: 'Live' },
  ],
  attention: [
    { id: 1, tone: 'warning', text: 'Gate B-02 · offline 31 min · 37 scans queued locally · bundle expires 16:00', action: 'Resolve', to: '/check-in/sync' },
    { id: 2, tone: 'warning', text: 'Lab 1-01 · offline 6 min · 4 scans queued', action: 'Resolve', to: '/check-in/sync' },
    { id: 3, tone: 'info', text: 'Gate A-05 · bundle expires in 20 min — refresh when online', action: 'Refresh', to: '/check-in/devices' },
  ],
};

export const scansMock = [
  { id: 's1', time: '14:31:08', ticket: 'TKT-8F3A…', attendee: 'Ahmed S.', zone: 'Main entrance', device: 'A-03', actor: 'Gate staff 07', decision: 'admitted', source: 'Online' },
  { id: 's2', time: '14:28:44', ticket: 'TKT-21C9…', attendee: 'Rana Y.', zone: 'Main entrance', device: 'A-01', actor: 'Gate staff 02', decision: 'duplicate', source: 'Online' },
  { id: 's3', time: '14:20:10', ticket: 'TKT-77B0…', attendee: 'Karim F.', zone: 'Investor lounge', device: 'L-01', actor: 'Gate staff 11', decision: 'wrongZone', source: 'Online' },
  { id: 's4', time: '14:02:31', ticket: 'TKT-X9…', attendee: '—', zone: 'Main entrance', device: 'A-02', actor: 'Gate staff 03', decision: 'unknown', source: 'Online' },
  { id: 's5', time: '13:50:02', ticket: 'TKT-0D4E…', attendee: 'Hossam A.', zone: 'Main entrance', device: 'B-02', actor: 'Gate staff 05', decision: 'expired', source: 'Offline · synced' },
  { id: 's6', time: '12:40:55', ticket: 'TKT-5A11…', attendee: 'Mai K.', zone: 'Workshop Lab 1', device: 'W-01', actor: 'Gate staff 09', decision: 'notEntitled', source: 'Online' },
];

export const devicesMock = [
  { id: 'A-01', zone: 'Main entrance · Z1', staff: 'Gate staff 02', bundle: { tone: 'success', text: 'Valid until 16:00' }, queued: 0, status: 'Online' },
  { id: 'A-05', zone: 'Main entrance · Z1', staff: 'Gate staff 06', bundle: { tone: 'warning', text: 'Expires in 20 min' }, queued: 0, status: 'Online' },
  { id: 'B-02', zone: 'Main entrance · Z1', staff: 'Gate staff 05', bundle: { tone: 'warning', text: 'Expires 16:00' }, queued: 37, status: 'Offline' },
  { id: 'L-01', zone: 'Investor lounge', staff: 'Gate staff 11', bundle: { tone: 'success', text: 'Valid until 16:00' }, queued: 0, status: 'Online' },
  { id: 'W-02', zone: null, staff: null, bundle: null, queued: null, status: 'Not assigned' },
];
export const ZONES = ['Main entrance · Z1', 'Investor lounge', 'Workshop Lab 1', 'Startup tent'];
export const STAFF = ['Gate staff 02', 'Gate staff 05', 'Gate staff 06', 'Gate staff 07', 'Gate staff 11'];

export const syncMock = {
  conflicts: [
    { id: 'c1', ticket: 'TKT-21C9…', text: 'Same ticket admitted on two offline devices', devices: 'A-01, B-02', times: '09:41 · 09:43', status: 'Open' },
    { id: 'c2', ticket: 'TKT-0D4E…', text: 'Scanned offline after ticket was revoked', devices: 'B-02', times: '13:50', status: 'Open' },
    { id: 'c3', ticket: 'TKT-33F7…', text: 'Scanned offline after refund', devices: 'Lab 1-01', times: '12:05', status: 'Open' },
  ],
  batches: [
    { id: 'SB-1182', device: 'B-02', scans: 41, received: '14:05', result: '38 admitted · 2 conflicts · 1 denied' },
    { id: 'SB-1181', device: 'Lab 1-01', scans: 12, received: '12:30', result: '11 admitted · 1 conflict' },
    { id: 'SB-1179', device: 'A-01', scans: 5, received: '10:02', result: '5 admitted' },
  ],
};
