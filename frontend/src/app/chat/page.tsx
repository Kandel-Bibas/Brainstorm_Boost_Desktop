'use client';

import { Suspense } from 'react';
import { LoaderIcon } from 'lucide-react';
import { ChatPage } from '@/components/chat/ChatPage';

export default function ChatRoute() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center">
          <LoaderIcon className="size-6 animate-spin" />
        </div>
      }
    >
      <ChatPage />
    </Suspense>
  );
}
