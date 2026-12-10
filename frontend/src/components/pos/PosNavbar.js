'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ShoppingCart,
  PackageCheck,
  ReceiptText,
  Settings,
  RefreshCw,
  LogOut,
  Clock
} from 'lucide-react';
import { getPosHref, saveOutletId } from '@/lib/posNavigation';

export default function PosNavbar({
  user,
  outlets = [],
  selectedOutletId,
  onOutletChange,
  activeShift,
  onShiftClick,
  onRefreshCatalog,
  refreshing = false
}) {
  const pathname = usePathname();
  const router = useRouter();

  const isSuperAdmin = user?.role === 'pos_super_admin';
  const currentOutlet =
    outlets.find((o) => Number(o.id) === Number(selectedOutletId)) || user?.outlet;

  const isActive = (sub) => {
    if (sub === '/') {
      return pathname === '/pos' || pathname === '/';
    }
    return pathname === sub || pathname === `/pos${sub}` || pathname.startsWith(`/pos${sub}/`);
  };

  async function handleLogout() {
    try {
      await fetch('/api/pos/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    router.replace(getPosHref('/login'));
  }

  function handleOutletSelect(e) {
    const nextId = Number(e.target.value);
    saveOutletId(nextId);
    if (onOutletChange) onOutletChange(nextId);
  }

  return (
    <header className="pos-navbar">
      <div className="pos-nav-left">
        <Link href={getPosHref('/')} className="pos-brand">
          <span>{isSuperAdmin ? 'KSS RETAIL' : (currentOutlet?.name || 'KSS RETAIL')}</span>
          <span className="pos-brand-badge">POS</span>
        </Link>

        {isSuperAdmin && outlets.length > 0 ? (
          <select
            className="pos-outlet-select"
            value={selectedOutletId || currentOutlet?.id || ''}
            onChange={handleOutletSelect}
            title="Pilih Cabang / Gudang Aktif"
          >
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                [{o.code}] {o.name}{o.is_main_warehouse ? ' ★' : ''}
              </option>
            ))}
          </select>
        ) : (
          currentOutlet && (
            <span className="pos-outlet-pill">
              [{currentOutlet.code}] {currentOutlet.name}
            </span>
          )
        )}
      </div>

      <nav className="pos-nav-center">
        <Link href={getPosHref('/')} className={`pos-nav-link ${isActive('/') ? 'active' : ''}`}>
          <ShoppingCart size={15} />
          <span>Kasir</span>
        </Link>
        <Link
          href={getPosHref('/transfers')}
          className={`pos-nav-link ${isActive('/transfers') ? 'active' : ''}`}
        >
          <PackageCheck size={15} />
          <span>Terima & Stok</span>
        </Link>
        <Link
          href={getPosHref('/orders')}
          className={`pos-nav-link ${isActive('/orders') ? 'active' : ''}`}
        >
          <ReceiptText size={15} />
          <span>Riwayat Order</span>
        </Link>
        {isSuperAdmin && (
          <Link
            href={getPosHref('/admin')}
            className={`pos-nav-link ${isActive('/admin') ? 'active' : ''}`}
          >
            <Settings size={15} />
            <span>Admin</span>
          </Link>
        )}
      </nav>

      <div className="pos-nav-right">
        {onShiftClick && (
          <button
            type="button"
            onClick={onShiftClick}
            className={`pos-nav-btn ${activeShift ? 'shift-open' : 'shift-closed'}`}
            title={activeShift ? 'Klik untuk tutup shift kasir' : 'Klik untuk buka shift kasir'}
          >
            <Clock size={14} />
            <span>{activeShift ? 'Shift Aktif' : 'Buka Shift'}</span>
          </button>
        )}

        {onRefreshCatalog && (
          <button
            type="button"
            onClick={onRefreshCatalog}
            disabled={refreshing}
            className="pos-nav-btn"
            title="Refresh stok & harga pricelist langsung dari Odoo"
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            <span>{refreshing ? 'Sync...' : 'Sync Odoo'}</span>
          </button>
        )}

        {user && (
          <span className="pos-outlet-pill" title={`${user.email} (${user.role})`}>
            {user.name}
          </span>
        )}

        <button
          type="button"
          onClick={handleLogout}
          className="pos-nav-btn"
          title="Keluar dari POS"
        >
          <LogOut size={14} />
        </button>
      </div>
    </header>
  );
}
