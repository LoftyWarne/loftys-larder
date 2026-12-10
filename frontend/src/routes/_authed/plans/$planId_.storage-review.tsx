import { createFileRoute } from '@tanstack/react-router';

import { StorageReviewPage } from '../../-components/storage-review-page.tsx';

export const Route = createFileRoute('/_authed/plans/$planId_/storage-review')({
  component: StorageReviewPage,
});
