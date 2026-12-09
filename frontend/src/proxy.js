import { NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, verifyJwtToken } from '@/lib/auth';
import { POS_COOKIE_NAME, verifyPosJwt } from '@/lib/posAuth';

function isPosSubdomain(request) {
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').toLowerCase();
  return host.startsWith('pos.');
}

function handlePosRouting(request, effectivePath, isSubdomain) {
  const posToken = request.cookies.get(POS_COOKIE_NAME)?.value;
  const decoded = posToken ? verifyPosJwt(posToken) : null;

  const loginTarget = isSubdomain ? '/login' : '/pos/login';
  const homeTarget = isSubdomain ? '/' : '/pos';

  // 1. Login page
  if (effectivePath === '/pos/login') {
    if (decoded) {
      return NextResponse.redirect(new URL(homeTarget, request.url));
    }
    const res = isSubdomain
      ? NextResponse.rewrite(new URL('/pos/login', request.url))
      : NextResponse.next();
    if (posToken && !decoded) res.cookies.delete(POS_COOKIE_NAME);
    return res;
  }

  // 2. Protected POS pages
  if (!decoded) {
    const res = NextResponse.redirect(new URL(loginTarget, request.url));
    if (posToken) res.cookies.delete(POS_COOKIE_NAME);
    return res;
  }

  // 3. Admin guard for /pos/admin
  if (effectivePath.startsWith('/pos/admin') && decoded.role !== 'pos_super_admin') {
    return NextResponse.redirect(new URL(homeTarget, request.url));
  }

  if (isSubdomain) {
    const rewriteUrl = new URL(effectivePath + request.nextUrl.search, request.url);
    return NextResponse.rewrite(rewriteUrl);
  }
  return NextResponse.next();
}

export function proxy(request) {
  const { pathname } = request.nextUrl;

  // Never intercept API routes or Next.js static assets
  if (pathname.startsWith('/api/') || pathname.startsWith('/_next/') || pathname.startsWith('/icons/')) {
    return NextResponse.next();
  }

  // A. Host-based routing for pos.kantiss.com (and pos.localhost:3000)
  if (isPosSubdomain(request)) {
    const effectivePath = pathname === '/'
      ? '/pos'
      : (pathname.startsWith('/pos') ? pathname : `/pos${pathname}`);
    return handlePosRouting(request, effectivePath, true);
  }

  // B. Direct /pos/* access (e.g., localhost:3000/pos)
  if (pathname === '/pos' || pathname.startsWith('/pos/')) {
    return handlePosRouting(request, pathname, false);
  }

  // C. Existing Vendor PWA routing (vendor.kantiss.com) — 100% unchanged
  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  const decoded = token ? verifyJwtToken(token) : null;

  if (pathname === '/login') {
    if (decoded) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    if (token && !decoded) {
      const res = NextResponse.next();
      res.cookies.delete(AUTH_COOKIE_NAME);
      return res;
    }
    return NextResponse.next();
  }

  if (!decoded) {
    const loginUrl = new URL('/login', request.url);
    const res = NextResponse.redirect(loginUrl);
    if (token) {
      res.cookies.delete(AUTH_COOKIE_NAME);
    }
    return res;
  }

  if (pathname.startsWith('/admin/buyers')) {
    if (!['master_admin', 'admin'].includes(decoded.role)) {
      return NextResponse.redirect(new URL('/', request.url));
    }
  } else if (pathname.startsWith('/admin') && decoded.role !== 'master_admin') {
    return NextResponse.redirect(new URL('/', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/',
    '/login',
    '/orders/:path*',
    '/admin/:path*',
    '/pos',
    '/pos/:path*',
    '/stock',
    '/transfers'
  ]
};
