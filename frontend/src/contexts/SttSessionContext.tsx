'use client';

import { createContext, useContext, useState, ReactNode } from 'react';

interface SessionState {
  remembered: { model: string; language: string } | null;
  remember: (model: string, language: string) => void;
  clear: () => void;
}

const Ctx = createContext<SessionState | null>(null);

export function SttSessionProvider({ children }: { children: ReactNode }) {
  const [remembered, setRemembered] = useState<SessionState['remembered']>(null);

  const value: SessionState = {
    remembered,
    remember: (model, language) => setRemembered({ model, language }),
    clear: () => setRemembered(null),
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSttSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSttSession must be used inside SttSessionProvider');
  return v;
}
