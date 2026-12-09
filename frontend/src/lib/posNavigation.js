'use client';

export function isPosSubdomainClient() {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.toLowerCase().startsWith('pos.');
}

/**
 * Resolves internal POS links so they work identically on:
 * - pos.kantiss.com  -> '/', '/orders', '/transfers', '/admin', '/login'
 * - localhost:3000   -> '/pos', '/pos/orders', '/pos/transfers', '/pos/admin', '/pos/login'
 */
export function getPosHref(subPath = '/') {
  const clean = subPath.startsWith('/') ? subPath : `/${subPath}`;
  if (isPosSubdomainClient()) {
    return clean;
  }
  return clean === '/' ? '/pos' : `/pos${clean}`;
}

export function formatIDR(value) {
  const num = Math.round(Number(value || 0));
  return 'Rp ' + num.toLocaleString('id-ID');
}

export function formatDateTime(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  } catch {
    return String(iso);
  }
}

export const PAPER_WIDTH_KEY = 'texansa_pos_paper_width';
export const OUTLET_STORAGE_KEY = 'texansa_pos_outlet_id';

export function getSavedPaperWidth() {
  if (typeof window === 'undefined') return '80mm';
  const saved = window.localStorage.getItem(PAPER_WIDTH_KEY);
  return saved === '58mm' || saved === '80mm' ? saved : '80mm';
}

export function savePaperWidth(width) {
  if (typeof window === 'undefined') return;
  if (width === '58mm' || width === '80mm') {
    window.localStorage.setItem(PAPER_WIDTH_KEY, width);
  }
}

export function getSavedOutletId() {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(OUTLET_STORAGE_KEY);
  return raw ? Number(raw) : null;
}

export function saveOutletId(id) {
  if (typeof window === 'undefined') return;
  if (id) window.localStorage.setItem(OUTLET_STORAGE_KEY, String(id));
}

export function playBeep(type = 'ok') {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (type === 'err') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(240, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046, ctx.currentTime);
      gain.gain.setValueAtTime(0.07, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    }
    setTimeout(() => ctx.close().catch(() => {}), 250);
  } catch {
    // Ignore audio errors when browser blocks autoplay
  }
}
