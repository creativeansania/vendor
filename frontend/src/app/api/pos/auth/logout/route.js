import { NextResponse } from 'next/server';
import { POS_COOKIE_NAME } from '@/lib/posAuth';

export async function POST() {
  const res = NextResponse.json({ success: true });
  res.cookies.set(POS_COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: '/'
  });
  return res;
}
