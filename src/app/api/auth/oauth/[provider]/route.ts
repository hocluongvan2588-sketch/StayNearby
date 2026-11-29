import { NextResponse } from 'next/server';
import {
  buildAuthorizeUrl,
  isOAuthConfigured,
  signOAuthState,
  type OAuthProvider,
} from '@/lib/auth/oauth';

const PROVIDERS: OAuthProvider[] = ['google', 'apple'];

function parseProvider(value: string): OAuthProvider | null {
  return (PROVIDERS as string[]).includes(value) ? (value as OAuthProvider) : null;
}

/** Starts the OAuth dance. Popup flow stays in-page; redirect flow is for /login. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: providerParam } = await params;
  const provider = parseProvider(providerParam);
  const url = new URL(req.url);
  const flow = url.searchParams.get('flow') === 'redirect' ? 'redirect' : 'popup';
  const returnTo = url.searchParams.get('next') || '/';

  if (!provider) {
    return NextResponse.json({ ok: false, error: { message: 'Unknown provider.' } }, { status: 404 });
  }
  if (!isOAuthConfigured(provider)) {
    return NextResponse.json(
      { ok: false, error: { message: `${provider} OAuth is not configured yet.` } },
      { status: 503 },
    );
  }

  const state = signOAuthState({
    flow,
    returnTo: returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/',
  });
  return NextResponse.redirect(buildAuthorizeUrl(provider, state));
}
