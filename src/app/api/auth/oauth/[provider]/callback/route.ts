import { NextResponse } from 'next/server';
import {
  exchangeCode,
  upsertOAuthUser,
  verifyOAuthState,
  type OAuthProvider,
} from '@/lib/auth/oauth';
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/lib/auth/session';

const PROVIDERS: OAuthProvider[] = ['google', 'apple'];

function parseProvider(value: string): OAuthProvider | null {
  return (PROVIDERS as string[]).includes(value) ? (value as OAuthProvider) : null;
}

function popupClosePage(ok: boolean, message: string): string {
  const payload = JSON.stringify({ type: 'vietnomad-auth', ok, message });
  return `<!doctype html><html><head><meta charset="utf-8"><title>Đăng nhập</title></head><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#FAF8F3;color:#17221E">
<script>try{window.opener&&window.opener.postMessage(${payload},window.location.origin)}catch(e){}setTimeout(function(){window.close()},400);setTimeout(function(){location.href='/'},2500)</script>
<p style="padding:24px;text-align:center">${ok ? 'Đăng nhập thành công. Bạn có thể đóng cửa sổ này.' : message}</p>
</body></html>`;
}

async function finish(
  req: Request,
  provider: OAuthProvider,
  code: string | null,
  state: string | null,
  firstLoginName?: string | null,
) {
  const parsedState = verifyOAuthState(state);
  if (!parsedState || !code) {
    return new NextResponse(popupClosePage(false, 'Phiên đăng nhập không hợp lệ. Vui lòng thử lại.'), {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  try {
    const identity = await exchangeCode(provider, code);
    if (!identity.name && firstLoginName) identity.name = firstLoginName;
    const userId = await upsertOAuthUser(identity);

    if (parsedState.flow === 'popup') {
      const res = new NextResponse(popupClosePage(true, ''), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
      res.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(userId), {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 14,
      });
      return res;
    }

    const res = NextResponse.redirect(new URL(parsedState.returnTo, req.url));
    res.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(userId), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 14,
    });
    return res;
  } catch {
    return new NextResponse(popupClosePage(false, 'Đăng nhập thất bại. Vui lòng thử lại.'), {
      status: 401,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: providerParam } = await params;
  const provider = parseProvider(providerParam);
  if (!provider) return NextResponse.json({ ok: false }, { status: 404 });
  const url = new URL(req.url);
  return finish(req, provider, url.searchParams.get('code'), url.searchParams.get('state'));
}

/** Apple Sign in with Apple posts the code back as form_post. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: providerParam } = await params;
  const provider = parseProvider(providerParam);
  if (!provider) return NextResponse.json({ ok: false }, { status: 404 });
  const form = await req.formData();
  const rawUser = form.get('user');
  let firstLoginName: string | null = null;
  if (typeof rawUser === 'string' && rawUser) {
    try {
      const parsed = JSON.parse(rawUser) as { name?: { firstName?: string; lastName?: string } };
      const first = parsed.name?.firstName ?? '';
      const last = parsed.name?.lastName ?? '';
      firstLoginName = `${first} ${last}`.trim() || null;
    } catch {
      // Ignore malformed optional name payload
    }
  }
  return finish(
    req,
    provider,
    typeof form.get('code') === 'string' ? (form.get('code') as string) : null,
    typeof form.get('state') === 'string' ? (form.get('state') as string) : null,
    firstLoginName,
  );
}
