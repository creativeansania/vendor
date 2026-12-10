'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Store,
  Users,
  Plus,
  Edit3,
  RefreshCw,
  X,
  CheckCircle2
} from 'lucide-react';
import PosNavbar from '@/components/pos/PosNavbar';
import { getPosHref, getSavedOutletId, saveOutletId } from '@/lib/posNavigation';

const EMPTY_OUTLET = {
  id: null,
  code: '',
  name: '',
  address: '',
  phone: '',
  receipt_header: '',
  receipt_footer: 'Terima kasih telah berbelanja!',
  odoo_warehouse_id: '',
  odoo_warehouse_code: '',
  odoo_stock_location_id: '',
  odoo_pricelist_id: '',
  odoo_pricelist_name: '',
  odoo_default_partner_id: '',
  odoo_cash_journal_id: '',
  odoo_bank_journal_id: '',
  is_main_warehouse: false,
  is_active: true
};

const EMPTY_USER = {
  id: null,
  name: '',
  email: '',
  password: '',
  role: 'pos_cashier',
  outlet_id: '',
  is_active: true
};

export default function PosAdminPage() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [selectedOutletId, setSelectedOutletId] = useState(null);
  const [activeTab, setActiveTab] = useState('outlets'); // 'outlets' | 'users'

  const [outlets, setOutlets] = useState([]);
  const [users, setUsers] = useState([]);
  const [odooOptions, setOdooOptions] = useState({
    warehouses: [],
    pricelists: [],
    journals: [],
    partners: []
  });
  const [loading, setLoading] = useState(true);
  const [syncingAll, setSyncingAll] = useState(false);

  // Modals
  const [outletModal, setOutletModal] = useState(false);
  const [outletForm, setOutletForm] = useState(EMPTY_OUTLET);
  const [savingOutlet, setSavingOutlet] = useState(false);

  const [userModal, setUserModal] = useState(false);
  const [userForm, setUserForm] = useState(EMPTY_USER);
  const [savingUser, setSavingUser] = useState(false);

  const [toast, setToast] = useState(null);
  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [outRes, usrRes, optRes] = await Promise.all([
        fetch('/api/pos/admin/outlets'),
        fetch('/api/pos/admin/users'),
        fetch('/api/pos/admin/odoo-options')
      ]);
      if (outRes.ok) {
        const d = await outRes.json();
        setOutlets(d.outlets || []);
      }
      if (usrRes.ok) {
        const d = await usrRes.json();
        setUsers(d.users || []);
      }
      if (optRes.ok) {
        const d = await optRes.json();
        setOdooOptions(d);
      }
    } catch {
      showToast('Gagal memuat data admin POS', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    async function init() {
      const res = await fetch('/api/pos/auth/me');
      if (res.status === 401) {
        router.replace(getPosHref('/login'));
        return;
      }
      const data = await res.json();
      if (data.user?.role !== 'pos_super_admin') {
        router.replace(getPosHref('/'));
        return;
      }
      setUser(data.user);
      const savedId = getSavedOutletId();
      if (savedId) setSelectedOutletId(savedId);
      else if (data.outlets?.[0]) {
        setSelectedOutletId(data.outlets[0].id);
        saveOutletId(data.outlets[0].id);
      }
      loadAll();
    }
    init();
  }, [router, loadAll]);

  function openNewOutlet() {
    const defaultCash = odooOptions.journals.find((j) => j.type === 'cash')?.id || '';
    const defaultBank = odooOptions.journals.find((j) => j.type === 'bank')?.id || '';
    const defaultPartner =
      odooOptions.partners.find((p) => (p.name || '').toLowerCase().includes('walk-in'))?.id ||
      odooOptions.partners[0]?.id ||
      '';
    setOutletForm({
      ...EMPTY_OUTLET,
      odoo_cash_journal_id: defaultCash,
      odoo_bank_journal_id: defaultBank,
      odoo_default_partner_id: defaultPartner
    });
    setOutletModal(true);
  }

  function openEditOutlet(o) {
    setOutletForm({
      id: o.id,
      code: o.code || '',
      name: o.name || '',
      address: o.address || '',
      phone: o.phone || '',
      receipt_header: o.receipt_header || '',
      receipt_footer: o.receipt_footer || '',
      odoo_warehouse_id: o.odoo_warehouse_id || '',
      odoo_warehouse_code: o.odoo_warehouse_code || '',
      odoo_stock_location_id: o.odoo_stock_location_id || '',
      odoo_pricelist_id: o.odoo_pricelist_id || '',
      odoo_pricelist_name: o.odoo_pricelist_name || '',
      odoo_default_partner_id: o.odoo_default_partner_id || '',
      odoo_cash_journal_id: o.odoo_cash_journal_id || '',
      odoo_bank_journal_id: o.odoo_bank_journal_id || '',
      is_main_warehouse: Boolean(o.is_main_warehouse),
      is_active: o.is_active !== false
    });
    setOutletModal(true);
  }

  function handleWarehouseSelect(whId) {
    const wh = odooOptions.warehouses.find((w) => String(w.id) === String(whId));
    setOutletForm((prev) => ({
      ...prev,
      odoo_warehouse_id: whId,
      odoo_warehouse_code: wh?.code || prev.odoo_warehouse_code,
      odoo_stock_location_id: wh?.lot_stock_id || prev.odoo_stock_location_id,
      code: prev.code || wh?.code || '',
      name: prev.name || wh?.name || ''
    }));
  }

  function handlePricelistSelect(plId) {
    const pl = odooOptions.pricelists.find((p) => String(p.id) === String(plId));
    setOutletForm((prev) => ({
      ...prev,
      odoo_pricelist_id: plId,
      odoo_pricelist_name: pl?.name || ''
    }));
  }

  async function handleSaveOutlet(e) {
    e.preventDefault();
    setSavingOutlet(true);
    try {
      const method = outletForm.id ? 'PATCH' : 'POST';
      const res = await fetch('/api/pos/admin/outlets', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(outletForm)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan outlet');
      showToast(outletForm.id ? 'Outlet diperbarui!' : 'Outlet baru berhasil ditambahkan!', 'success');
      setOutletModal(false);
      loadAll();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSavingOutlet(false);
    }
  }

  function openNewUser() {
    setUserForm({
      ...EMPTY_USER,
      outlet_id: outlets[0]?.id || ''
    });
    setUserModal(true);
  }

  function openEditUser(u) {
    setUserForm({
      id: u.id,
      name: u.name || '',
      email: u.email || '',
      password: '',
      role: u.role || 'pos_cashier',
      outlet_id: u.outlet_id || '',
      is_active: u.is_active !== false
    });
    setUserModal(true);
  }

  async function handleSaveUser(e) {
    e.preventDefault();
    setSavingUser(true);
    try {
      const method = userForm.id ? 'PATCH' : 'POST';
      const payload = { ...userForm };
      if (userForm.id && !payload.password) delete payload.password;

      const res = await fetch('/api/pos/admin/users', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan user POS');
      showToast(userForm.id ? 'User POS diperbarui!' : 'User POS baru berhasil dibuat!', 'success');
      setUserModal(false);
      loadAll();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSavingUser(false);
    }
  }

  async function handleBatchSyncAll() {
    setSyncingAll(true);
    try {
      const res = await fetch('/api/pos/admin/sync-orders', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal batch sync');
      showToast(
        `Sync selesai: ${data.succeeded || 0} berhasil, ${data.failed || 0} gagal dari ${data.processed || 0} order.`,
        data.failed ? 'info' : 'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSyncingAll(false);
    }
  }

  const cashJournals = odooOptions.journals.filter((j) => j.type === 'cash');
  const bankJournals = odooOptions.journals.filter((j) => j.type === 'bank');

  return (
    <div className="pos-app">
      <PosNavbar
        user={user}
        outlets={outlets}
        selectedOutletId={selectedOutletId}
        onOutletChange={(id) => setSelectedOutletId(id)}
      />

      <div className="pos-page-scroll">
        <div className="pos-page-inner">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>
                Admin KSS Retail POS — Toko, Pricelist & User Kasir
              </h1>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: '#64748B' }}>
                Hubungkan setiap toko POS ke Warehouse, Lokasi Stok, Pricelist, dan Journal di Odoo Company KSS RETAIL STORE (#11).
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="pos-btn pos-btn-teal"
                disabled={syncingAll}
                onClick={handleBatchSyncAll}
              >
                <RefreshCw size={14} className={syncingAll ? 'spin' : ''} />
                {syncingAll ? 'Menyinkronkan...' : 'Sync Semua Order Pending'}
              </button>
              <button type="button" className="pos-btn" onClick={loadAll}>
                <RefreshCw size={14} /> Refresh Odoo
              </button>
            </div>
          </div>

          <div className="pos-tabs">
            <button
              type="button"
              className={`pos-tab-btn ${activeTab === 'outlets' ? 'active' : ''}`}
              onClick={() => setActiveTab('outlets')}
            >
              <Store size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Cabang / Gudang ({outlets.length})
            </button>
            <button
              type="button"
              className={`pos-tab-btn ${activeTab === 'users' ? 'active' : ''}`}
              onClick={() => setActiveTab('users')}
            >
              <Users size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              User Kasir & Manager ({users.length})
            </button>
          </div>

          {/* TAB 1: OUTLETS */}
          {activeTab === 'outlets' && (
            <div className="pos-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <strong style={{ fontSize: 15 }}>Daftar Outlet & Mapping Odoo KSS RETAIL STORE</strong>
                <button type="button" className="pos-btn pos-btn-primary" onClick={openNewOutlet}>
                  <Plus size={15} /> Tambah Cabang
                </button>
              </div>

              <div className="pos-table-wrap">
                <table className="pos-table">
                  <thead>
                    <tr>
                      <th>Kode & Nama Cabang</th>
                      <th>Odoo Warehouse / Stock Loc</th>
                      <th>Pricelist Cabang</th>
                      <th>Journal Cash / Bank</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'right' }}>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: 24 }}>
                          Memuat data cabang...
                        </td>
                      </tr>
                    ) : (
                      outlets.map((o) => (
                        <tr key={o.id}>
                          <td>
                            <div style={{ fontWeight: 700 }}>
                              [{o.code}] {o.name}{' '}
                              {o.is_main_warehouse && (
                                <span className="pos-badge pos-badge-purple">Gudang Utama</span>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, color: '#64748B' }}>
                              {o.address || '-'} {o.phone ? `· ${o.phone}` : ''}
                            </div>
                          </td>
                          <td style={{ fontSize: 12.5 }}>
                            WH #{o.odoo_warehouse_id} ({o.odoo_warehouse_code || '-'})
                            <div style={{ fontSize: 11.5, color: '#64748B' }}>
                              Loc ID: {o.odoo_stock_location_id}
                            </div>
                          </td>
                          <td>
                            {o.odoo_pricelist_name ? (
                              <span className="pos-badge pos-badge-neutral">
                                #{o.odoo_pricelist_id} {o.odoo_pricelist_name}
                              </span>
                            ) : (
                              <span style={{ color: '#94A3B8', fontSize: 12 }}>Harga Default Produk</span>
                            )}
                          </td>
                          <td style={{ fontSize: 12 }}>
                            Cash #{o.odoo_cash_journal_id || '-'} / Bank #{o.odoo_bank_journal_id || '-'}
                          </td>
                          <td>
                            <span className={`pos-badge ${o.is_active ? 'pos-badge-success' : 'pos-badge-danger'}`}>
                              {o.is_active ? 'Aktif' : 'Nonaktif'}
                            </span>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="pos-btn pos-btn-sm"
                              onClick={() => openEditOutlet(o)}
                            >
                              <Edit3 size={13} /> Edit
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: USERS */}
          {activeTab === 'users' && (
            <div className="pos-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <strong style={{ fontSize: 15 }}>Daftar Akun User POS (Di Luar Lisensi Odoo)</strong>
                <button type="button" className="pos-btn pos-btn-primary" onClick={openNewUser}>
                  <Plus size={15} /> Tambah User POS
                </button>
              </div>

              <div className="pos-table-wrap">
                <table className="pos-table">
                  <thead>
                    <tr>
                      <th>Nama & Email</th>
                      <th>Role</th>
                      <th>Cabang Ditugaskan</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'right' }}>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div style={{ fontWeight: 700 }}>{u.name}</div>
                          <div style={{ fontSize: 12, color: '#64748B' }}>{u.email}</div>
                        </td>
                        <td>
                          <span className="pos-badge pos-badge-purple">{u.role}</span>
                        </td>
                        <td>
                          {u.outlet ? `[${u.outlet.code}] ${u.outlet.name}` : 'Semua Cabang'}
                        </td>
                        <td>
                          <span className={`pos-badge ${u.is_active ? 'pos-badge-success' : 'pos-badge-danger'}`}>
                            {u.is_active ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="pos-btn pos-btn-sm"
                            onClick={() => openEditUser(u)}
                          >
                            <Edit3 size={13} /> Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* OUTLET MODAL */}
      {outletModal && (
        <div className="pos-modal-backdrop" onClick={() => setOutletModal(false)}>
          <div className="pos-modal" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <div className="pos-modal-header">
              <span>{outletForm.id ? 'Edit Cabang / Outlet' : 'Tambah Cabang / Outlet Baru'}</span>
              <button
                type="button"
                onClick={() => setOutletModal(false)}
                style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveOutlet}>
              <div className="pos-modal-body">
                <div>
                  <label className="pos-label">Pilih Warehouse Odoo (Company KSS RETAIL STORE)</label>
                  <select
                    className="pos-select"
                    value={outletForm.odoo_warehouse_id}
                    onChange={(e) => handleWarehouseSelect(e.target.value)}
                    required
                  >
                    <option value="">-- Pilih Warehouse di Odoo --</option>
                    {odooOptions.warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        [{w.code}] {w.name} (Stock Loc #{w.lot_stock_id}: {w.lot_stock_name})
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
                  <div>
                    <label className="pos-label">Kode Cabang</label>
                    <input
                      type="text"
                      className="pos-input"
                      value={outletForm.code}
                      onChange={(e) => setOutletForm({ ...outletForm, code: e.target.value.toUpperCase() })}
                      placeholder="CBG01"
                      required
                    />
                  </div>
                  <div>
                    <label className="pos-label">Nama Cabang / Toko</label>
                    <input
                      type="text"
                      className="pos-input"
                      value={outletForm.name}
                      onChange={(e) => setOutletForm({ ...outletForm, name: e.target.value })}
                      placeholder="ANSATEX BANDUNG"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="pos-label">Pricelist Cabang (Odoo)</label>
                  <select
                    className="pos-select"
                    value={outletForm.odoo_pricelist_id}
                    onChange={(e) => handlePricelistSelect(e.target.value)}
                  >
                    <option value="">-- Gunakan Harga Jual Standar Produk --</option>
                    {odooOptions.pricelists.map((p) => (
                      <option key={p.id} value={p.id}>
                        #{p.id} — {p.name} ({p.currency})
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label className="pos-label">Journal Tunai (Cash)</label>
                    <select
                      className="pos-select"
                      value={outletForm.odoo_cash_journal_id}
                      onChange={(e) => setOutletForm({ ...outletForm, odoo_cash_journal_id: e.target.value })}
                    >
                      <option value="">-- Pilih Journal Cash --</option>
                      {cashJournals.map((j) => (
                        <option key={j.id} value={j.id}>
                          [{j.code}] {j.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="pos-label">Journal Non-Tunai (QRIS/Bank/EDC)</label>
                    <select
                      className="pos-select"
                      value={outletForm.odoo_bank_journal_id}
                      onChange={(e) => setOutletForm({ ...outletForm, odoo_bank_journal_id: e.target.value })}
                    >
                      <option value="">-- Pilih Journal Bank --</option>
                      {bankJournals.map((j) => (
                        <option key={j.id} value={j.id}>
                          [{j.code}] {j.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="pos-label">Default Walk-in Customer Partner (Odoo)</label>
                  <select
                    className="pos-select"
                    value={outletForm.odoo_default_partner_id}
                    onChange={(e) => setOutletForm({ ...outletForm, odoo_default_partner_id: e.target.value })}
                  >
                    <option value="">-- Pilih Customer Default --</option>
                    {odooOptions.partners.map((p) => (
                      <option key={p.id} value={p.id}>
                        #{p.id} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
                  <div>
                    <label className="pos-label">Alamat Cabang (Struk)</label>
                    <input
                      type="text"
                      className="pos-input"
                      value={outletForm.address}
                      onChange={(e) => setOutletForm({ ...outletForm, address: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="pos-label">No. Telp (Struk)</label>
                    <input
                      type="text"
                      className="pos-input"
                      value={outletForm.phone}
                      onChange={(e) => setOutletForm({ ...outletForm, phone: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label className="pos-label">Header Struk</label>
                    <input
                      type="text"
                      className="pos-input"
                      value={outletForm.receipt_header}
                      onChange={(e) => setOutletForm({ ...outletForm, receipt_header: e.target.value })}
                      placeholder="NAMA TOKO"
                    />
                  </div>
                  <div>
                    <label className="pos-label">Footer Struk</label>
                    <input
                      type="text"
                      className="pos-input"
                      value={outletForm.receipt_footer}
                      onChange={(e) => setOutletForm({ ...outletForm, receipt_footer: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 20, marginTop: 4 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={outletForm.is_main_warehouse}
                      onChange={(e) => setOutletForm({ ...outletForm, is_main_warehouse: e.target.checked })}
                    />
                    Tandai sebagai Gudang Utama
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={outletForm.is_active}
                      onChange={(e) => setOutletForm({ ...outletForm, is_active: e.target.checked })}
                    />
                    Outlet Aktif
                  </label>
                </div>
              </div>

              <div className="pos-modal-footer">
                <button type="button" className="pos-btn" onClick={() => setOutletModal(false)}>
                  Batal
                </button>
                <button type="submit" className="pos-btn pos-btn-primary" disabled={savingOutlet}>
                  <CheckCircle2 size={15} />
                  {savingOutlet ? 'Menyimpan...' : 'Simpan Cabang'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* USER MODAL */}
      {userModal && (
        <div className="pos-modal-backdrop" onClick={() => setUserModal(false)}>
          <div className="pos-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pos-modal-header">
              <span>{userForm.id ? 'Edit User POS' : 'Tambah User POS Baru'}</span>
              <button
                type="button"
                onClick={() => setUserModal(false)}
                style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveUser}>
              <div className="pos-modal-body">
                <div>
                  <label className="pos-label">Nama Lengkap</label>
                  <input
                    type="text"
                    className="pos-input"
                    value={userForm.name}
                    onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="pos-label">Email Login POS</label>
                  <input
                    type="email"
                    className="pos-input"
                    value={userForm.email}
                    onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                    disabled={Boolean(userForm.id)}
                    required
                  />
                </div>
                <div>
                  <label className="pos-label">
                    Password {userForm.id ? '(Kosongkan jika tidak diubah)' : ''}
                  </label>
                  <input
                    type="password"
                    className="pos-input"
                    value={userForm.password}
                    onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                    required={!userForm.id}
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label className="pos-label">Role</label>
                    <select
                      className="pos-select"
                      value={userForm.role}
                      onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}
                    >
                      <option value="pos_cashier">Kasir (pos_cashier)</option>
                      <option value="pos_manager">Kepala Cabang (pos_manager)</option>
                      <option value="pos_super_admin">Super Admin (pos_super_admin)</option>
                    </select>
                  </div>
                  <div>
                    <label className="pos-label">
                      Gudang / Cabang {userForm.role !== 'pos_super_admin' ? '(Wajib 1 Gudang)' : '(Opsional)'}
                    </label>
                    <select
                      className="pos-select"
                      value={userForm.outlet_id}
                      onChange={(e) => setUserForm({ ...userForm, outlet_id: e.target.value })}
                      required={userForm.role !== 'pos_super_admin'}
                    >
                      <option value="">
                        {userForm.role === 'pos_super_admin'
                          ? '-- Semua Gudang (Super Admin) --'
                          : '-- Pilih 1 Gudang / Cabang --'}
                      </option>
                      {outlets.map((o) => (
                        <option key={o.id} value={o.id}>
                          [{o.code}] {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={userForm.is_active}
                    onChange={(e) => setUserForm({ ...userForm, is_active: e.target.checked })}
                  />
                  Akun Aktif
                </label>
              </div>
              <div className="pos-modal-footer">
                <button type="button" className="pos-btn" onClick={() => setUserModal(false)}>
                  Batal
                </button>
                <button type="submit" className="pos-btn pos-btn-primary" disabled={savingUser}>
                  <CheckCircle2 size={15} />
                  {savingUser ? 'Menyimpan...' : 'Simpan User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && <div className={`pos-toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}
