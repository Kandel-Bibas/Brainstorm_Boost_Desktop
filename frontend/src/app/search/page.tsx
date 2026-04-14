'use client';

import { Suspense } from 'react';
import { LoaderIcon } from 'lucide-react';
import { QueryPage } from '@/components/query/QueryPage';

export default function SearchRoute() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center">
          <LoaderIcon className="size-6 animate-spin" />
        </div>
      }
    >
      <QueryPage />
    </Suspense>
  );
}
