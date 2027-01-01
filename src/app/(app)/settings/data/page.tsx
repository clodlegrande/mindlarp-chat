import type { Metadata } from 'next';

import { DataControls } from '@/components/settings/data-controls';

export const metadata: Metadata = { title: 'Data & export' };

// Streaming exports walk every user table; give the action the same headroom
// as the chat route instead of the default serverless timeout.
export const maxDuration = 300;

export default function DataSettingsPage() {
  return <DataControls />;
}
