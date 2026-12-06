'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import type { SessionUser } from '@/lib/auth/session';
import type { DemoAccount } from '@/lib/demo-accounts';
import { AuthModal } from './AuthModal';

/**
 * The quick demo login is available on every route, and the modal is mounted
 * once here — but the flag that gates it (`NEXT_PUBLIC_ENABLE_DEMO`) is only
 * trustworthy on the server, so the modal asks `GET /api/auth/demo` the first
 * time a signed-out visitor opens it. One request per page load, and none at
 * all for somebody who never opens the popup or is already signed in.
 */
let demoAccountsCache: Promise<DemoAccount[]> | null = null;

function loadDemoAccounts(): Promise<DemoAccount[]> {
  if (!demoAccountsCache) {
    demoAccountsCache = fetch('/api/auth/demo', { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<{ accounts?: DemoAccount[] }>) : null))
      .then((json) => json?.accounts ?? [])
      .catch(() => {
        demoAccountsCache = null;
        return [];
      });
  }
  return demoAccountsCache;
}

function useDemoAccounts(active: boolean): DemoAccount[] {
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void loadDemoAccounts().then((list) => {
      if (live) setAccounts(list);
    });
    return () => {
      live = false;
    };
  }, [active]);
  return accounts;
}

interface OpenAuthOptions {
  mode?: 'login' | 'register';
  onSuccess?: () => void | Promise<void>;
}

interface AuthContextValue {
  user: SessionUser | null;
  openAuth: (options?: OpenAuthOptions) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  initialUser,
  children,
}: {
  initialUser: SessionUser | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const pendingRef = useRef<(() => void | Promise<void>) | null>(null);
  const demoAccounts = useDemoAccounts(open && !user);

  const fetchUser = useCallback(async (): Promise<SessionUser | null> => {
    try {
      const res = await fetch('/api/auth/session', { cache: 'no-store' });
      const json = (await res.json()) as { ok: boolean; user?: SessionUser | null };
      const next = json.ok ? (json.user ?? null) : null;
      setUser(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  const openAuth = useCallback((options?: OpenAuthOptions) => {
    setMode(options?.mode ?? 'login');
    pendingRef.current = options?.onSuccess ?? null;
    setOpen(true);
  }, []);

  /** Called by the modal after email or social login succeeds. */
  const handleAuthed = useCallback(
    async (nextUser: SessionUser) => {
      setUser(nextUser);
      setOpen(false);
      // Re-sync server-passed props (StayCard.isAuthenticated, host user, …)
      // so every consumer flips without a full page reload.
      router.refresh();
      const run = pendingRef.current;
      pendingRef.current = null;
      if (run) {
        try {
          await run();
        } catch {
          // The action itself failed; the visitor is still logged in.
        }
      }
    },
    [router],
  );

  // OAuth popup flow: the callback page posts a message back to this tab.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const data = event.data as { type?: string; ok?: boolean } | null;
      if (!data || data.type !== 'vietnomad-auth' || !data.ok) return;
      if (event.origin !== window.location.origin) return;
      void (async () => {
        const nextUser = await fetchUser();
        if (nextUser) await handleAuthed(nextUser);
        else setOpen(false);
      })();
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fetchUser, handleAuthed]);

  const value = useMemo<AuthContextValue>(() => ({ user, openAuth }), [user, openAuth]);

  return (
    <AuthContext.Provider value={value}>
      {children}
      {open && (
        <AuthModal
          mode={mode}
          onModeChange={setMode}
          onClose={() => {
            setOpen(false);
            pendingRef.current = null;
          }}
          onAuthed={handleAuthed}
          demoAccounts={demoAccounts}
        />
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/**
 * Run an account-gated action: executes immediately when signed in, otherwise
 * opens the auth modal and replays the action (captured at click time, so no
 * typed-in state is lost) after login succeeds.
 */
export function useAuthedAction(): (action: () => void | Promise<void>, onRequireAuth?: () => void) => void {
  const { user, openAuth } = useAuth();
  return useCallback(
    (action, onRequireAuth) => {
      if (user) {
        void action();
        return;
      }
      onRequireAuth?.();
      openAuth({ onSuccess: action });
    },
    [user, openAuth],
  );
}
