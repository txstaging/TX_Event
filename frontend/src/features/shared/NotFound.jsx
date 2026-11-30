'use client';

import { EmptyState, Button } from '@/components/ui';

export default function NotFound() {
  return <EmptyState icon="search" title="Page not found" text="This screen does not exist or has moved." action={<Button variant="primary" to="/dashboard">Back to dashboard</Button>} />;
}
