'use client';

import { Button, Card, EmptyState } from '@/components/ui';

/** HF · RP-02 Report — No access (403). Reusable by any report screen. */
export default function NoAccess({ report = 'This report' }) {
  return (
    <Card>
      <EmptyState icon="shield" title="You don’t have access to this report"
        text={`${report} is limited to organizer roles. Gate staff can use Check-in. Ask an organizer owner if you need access.`}
        action={<Button to="/check-in">Go to Check-in</Button>} />
    </Card>
  );
}
