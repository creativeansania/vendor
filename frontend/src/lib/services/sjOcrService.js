import { supabaseServer } from '../supabaseServer.js';

const DEFAULT_OCR_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'];

const SJ_OCR_PROMPT = `Kamu adalah asisten ekstraksi data Surat Jalan (SJ) produksi kerudung/garmen untuk PT Kanti Sehati Sukses (Kantiss).
Kamu bisa menerima 1 foto (lembar SJ saja) ATAU beberapa foto sekaligus (misalnya Foto 1 = Lembar SJ Utama yang bertuliskan "Rincian Terlampir" dan Foto 2+ = Lembar Lampiran Rincian Warna/Qty).

Gabungkan informasi dari SEMUA foto yang diberikan dan kembalikan HANYA JSON valid (tanpa markdown) dengan skema persis berikut:
{
  "no_surat_jalan": string | null,
  "tanggal_sj": string | null,
  "sales_order": string | null,
  "has_attached_detail_note": boolean,
  "total_qty": number | null,
  "total_colors": number | null,
  "notes": string | null,
  "items": [
    {
      "mo_name": string | null,
      "sales_order": string | null,
      "artikel": string | null,
      "warna": string | null,
      "qty_grade_a": number,
      "qty_grade_b": number,
      "unit": string | null,
      "raw_text": string
    }
  ]
}

Aturan PENTING:
1. Angka ribuan Indonesia: "1.100", "10.880", "2.500" adalah 1100, 10880, 2500 (BUKAN angka desimal).
2. Jika tertulis satuan "kodi" (1 kodi = 20 pcs) atau "lusin"/"lsn" (1 lusin = 12 pcs), konversikan qty ke pcs dan catat di raw_text. Jika "pc"/"pcs" biarkan apa adanya.
3. Normalisasi Nomor MO: misal "VDIP/mo/00645" atau "vdkws / mo / 05722" -> "VDIP/MO/00645", "VDKWS/MO/05722" (huruf besar, tanpa spasi sekitar garis miring).
4. Format Nomor Sales Order contohnya: "ARUNIKA/051/10/26", "UMMA/023/09/2026", "ELZ/094/09/2026", "07/MKT/12/2026", "09/MKT/OL/12/2026". Jika tertulis di baris item ATAU di kolom Keterangan, isi di field sales_order!
5. Pisahkan "artikel" dan "warna" dengan rapi. Contoh: "KRD BELVA ARUNIKA BLACK" -> artikel: "KRD BELVA ARUNIKA", warna: "BLACK". "KRD BELVA ARUNIKA ENSIGN BLUE" -> artikel: "KRD BELVA ARUNIKA", warna: "ENSIGN BLUE".
6. Jika suatu baris secara eksplisit menyebut "Grade B" / "Gr B" / "BS" / "Reject", masukkan angkanya ke qty_grade_b (dan qty_grade_a = 0). Jika tidak disebut grade-nya, masukkan ke qty_grade_a (qty_grade_b = 0).
7. Jika pada lembar SJ utama tertulis "Rincian Terlampir" / "Detail Terlampir" dan tidak ada foto lampiran rincian warna yang menyertainya, set has_attached_detail_note = true. Jika foto lampiran rincian warna SUDAH ikut dilampirkan, ekstrak SEMUA baris warna dari lampiran tersebut ke dalam array items (jangan masukkan baris total gelondongan ke items!) dan set has_attached_detail_note = false.
8. Kembalikan HANYA JSON valid.`;

function getConfiguredModels() {
  const raw = String(process.env.GEMINI_OCR_MODELS || '').trim();
  if (!raw) return DEFAULT_OCR_MODELS;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : DEFAULT_OCR_MODELS;
}

function parseDataUrl(input) {
  const str = String(input || '').trim();
  const match = str.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: 'image/jpeg', data: str };
}

function cleanJsonResponseText(raw) {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export function normalizeMoName(raw) {
  if (!raw) return '';
  return String(raw)
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9/-]/g, '');
}

/**
 * Normalize Sales Order number so 2-digit year "ARUNIKA/051/10/26" matches "ARUNIKA/051/10/2026"
 */
export function normalizeSoKey(raw) {
  if (!raw) return '';
  let s = String(raw)
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[._-]+/g, '/');
  // Expand trailing /26 -> /2026 (2-digit year at end of SO)
  s = s.replace(/\/(\d{2})$/, '/20$1');
  return s;
}

const COLOR_SYNONYMS = {
  HITAM: 'BLACK',
  BLK: 'BLACK',
  PUTIH: 'WHITE',
  WHT: 'WHITE',
  BW: 'BROKEN WHITE',
  DONGKER: 'NAVY',
  NVY: 'NAVY',
  NAVI: 'NAVY',
  MARUN: 'MAROON',
  MRN: 'MAROON',
  MERAH: 'RED',
  BIRU: 'BLUE',
  HIJAU: 'GREEN',
  IJO: 'GREEN',
  KUNING: 'YELLOW',
  ABU: 'GREY',
  GRAY: 'GREY',
  COKLAT: 'BROWN',
  COKELAT: 'BROWN',
  MOCHA: 'MOCCA',
  UNGU: 'PURPLE',
  KRIM: 'CREAM',
  SALEM: 'SALMON',
  ORANYE: 'ORANGE',
  TERACOTA: 'TERRACOTTA',
  TERAKOTA: 'TERRACOTTA'
};

function tokenizeText(raw) {
  if (!raw) return [];
  return String(raw)
    .toUpperCase()
    .replace(/\bD\.\s*PINK\b/g, 'DUSTY PINK')
    .replace(/\bB\.\s*WHITE\b/g, 'BROKEN WHITE')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => COLOR_SYNONYMS[tok] || tok);
}

function extractProductColorAndBase(productName) {
  const raw = String(productName || '').trim();
  let rest = raw.replace(/^\[[^\]]*\]\s*/, '');
  let color = '';
  const paren = rest.match(/\(([^)]+)\)\s*$/);
  if (paren) {
    color = paren[1].split(',')[0].trim();
    rest = rest.replace(/\s*\([^)]+\)\s*$/, '').trim();
  }
  return { base: rest, color };
}

function parseIntSafe(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0;
  const cleaned = String(val).replace(/\./g, '').replace(/,/g, '.').replace(/[^\d.]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

/**
 * Extract structured Surat Jalan data from 1..5 images using Gemini Vision API.
 */
export async function extractSuratJalanFromImages(images = []) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi di server.');
  }

  if (!Array.isArray(images) || images.length === 0) {
    throw new Error('Minimal 1 foto Surat Jalan wajib diunggah.');
  }

  const parts = [{ text: SJ_OCR_PROMPT }];
  for (const img of images.slice(0, 5)) {
    const parsed = parseDataUrl(img);
    if (!parsed.data) continue;
    parts.push({
      inlineData: {
        mimeType: parsed.mimeType,
        data: parsed.data
      }
    });
  }

  if (parts.length <= 1) {
    throw new Error('Data foto tidak valid.');
  }

  const models = getConfiguredModels();
  let lastError = null;
  let usedModel = null;
  let rawText = '';

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json'
            }
          })
        });

        const text = await res.text();
        if (res.ok) {
          const json = JSON.parse(text);
          const candidateText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (candidateText) {
            rawText = candidateText;
            usedModel = model;
            break;
          }
          lastError = new Error(`Model ${model} mengembalikan respons kosong.`);
        } else {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = JSON.parse(text);
            errMsg = errJson?.error?.message || errMsg;
          } catch {}
          lastError = new Error(`[${model}] ${errMsg}`);

          // Transient overload/rate-limit -> short retry then try next model
          if ((res.status === 503 || res.status === 429) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 900));
            continue;
          }
          break;
        }
      } catch (fetchErr) {
        lastError = fetchErr;
        break;
      }
    }
    if (rawText) break;
  }

  if (!rawText) {
    throw new Error(
      `Gagal membaca foto Surat Jalan dengan AI Vision: ${lastError?.message || 'Layanan sedang sibuk, silakan coba lagi.'}`
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(cleanJsonResponseText(rawText));
  } catch (e) {
    throw new Error(`Hasil pembacaan AI tidak valid: ${e.message}`);
  }

  const topSo = parsed.sales_order ? String(parsed.sales_order).trim() : null;
  const items = Array.isArray(parsed.items)
    ? parsed.items.map((it, idx) => {
        const moClean = it.mo_name ? normalizeMoName(it.mo_name) : null;
        let itemSo = it.sales_order ? String(it.sales_order).trim() : topSo;
        // Rescue SO from raw_text if AI omitted sales_order field
        if (!itemSo && it.raw_text) {
          const soMatch = String(it.raw_text).match(/\b([A-Z0-9]{2,12}\/\d{2,4}\/\d{2}\/(?:20)?\d{2})\b/i);
          if (soMatch) itemSo = soMatch[1].toUpperCase();
        }
        return {
          index: idx,
          mo_name: moClean || null,
          sales_order: itemSo || null,
          artikel: it.artikel ? String(it.artikel).trim() : null,
          warna: it.warna ? String(it.warna).trim() : null,
          qty_grade_a: parseIntSafe(it.qty_grade_a),
          qty_grade_b: parseIntSafe(it.qty_grade_b),
          unit: it.unit ? String(it.unit).trim() : 'pcs',
          raw_text: it.raw_text ? String(it.raw_text).trim() : ''
        };
      })
    : [];

  const resolvedTopSo =
    topSo ||
    items.find((i) => i.sales_order)?.sales_order ||
    null;

  return {
    model: usedModel,
    no_surat_jalan: parsed.no_surat_jalan ? String(parsed.no_surat_jalan).trim() : '',
    tanggal_sj: parsed.tanggal_sj ? String(parsed.tanggal_sj).trim() : null,
    sales_order: resolvedTopSo,
    has_attached_detail_note: Boolean(parsed.has_attached_detail_note),
    total_qty: parsed.total_qty != null ? parseIntSafe(parsed.total_qty) : null,
    total_colors: parsed.total_colors != null ? parseIntSafe(parsed.total_colors) : null,
    notes: parsed.notes ? String(parsed.notes).trim() : null,
    items
  };
}

/**
 * Match extracted SJ items against active wip_orders in Supabase for the vendor/context.
 */
export async function matchSuratJalanItemsToOrders({
  extracted,
  user,
  vendorId = null,
  salesOrder = null,
  targetOrderId = null
}) {
  const isVendorUser = ['master_vendor', 'admin_vendor'].includes(user?.role);
  const scopedVendorId = isVendorUser ? Number(user.vendor_id) : (vendorId ? Number(vendorId) : null);

  const selectCols =
    'id, odoo_wip_id, odoo_mo_id, vendor_id, mo_name, mo_state, sales_order, product_name, qty_spk, qty_grade_a, qty_grade_b, no_surat_jalan_sfp, status_produksi, result_locked_at, is_active';

  // Fetch candidate orders cleanly:
  // 1) If targetOrderId given (Detail SPK page), fetch that order directly
  // 2) Otherwise fetch exact MO names (if any) + active orders for scoped vendor / SO
  const candidateMap = new Map();

  if (targetOrderId) {
    let q = supabaseServer.from('wip_orders').select(selectCols).eq('id', Number(targetOrderId));
    if (scopedVendorId) q = q.eq('vendor_id', scopedVendorId);
    const { data } = await q;
    for (const row of data || []) candidateMap.set(row.id, row);
  } else {
    const moNames = Array.from(
      new Set((extracted.items || []).map((i) => i.mo_name).filter(Boolean))
    );

    const queries = [];

    // Query 1: exact MO names & backorder prefixes (e.g. VDIP/MO/00645 matches VDIP/MO/00645-001)
    if (moNames.length > 0) {
      const orMoFilter = moNames.map((n) => `mo_name.ilike.${n}%`).join(',');
      let qMo = supabaseServer.from('wip_orders').select(selectCols).eq('is_active', true).or(orMoFilter).limit(100);
      if (scopedVendorId) qMo = qMo.eq('vendor_id', scopedVendorId);
      queries.push(qMo);
    }

    // Query 2: active orders matching selected SO or detected SO (expanding 2-digit year too)
    const soCandidates = new Set();
    if (salesOrder && salesOrder !== 'all') soCandidates.add(String(salesOrder).trim());
    if (extracted.sales_order) {
      soCandidates.add(extracted.sales_order);
      soCandidates.add(normalizeSoKey(extracted.sales_order));
    }
    for (const it of extracted.items || []) {
      if (it.sales_order) {
        soCandidates.add(it.sales_order);
        soCandidates.add(normalizeSoKey(it.sales_order));
      }
    }

    if (soCandidates.size > 0) {
      let qSo = supabaseServer
        .from('wip_orders')
        .select(selectCols)
        .eq('is_active', true)
        .in('sales_order', Array.from(soCandidates))
        .limit(400);
      if (scopedVendorId) qSo = qSo.eq('vendor_id', scopedVendorId);
      queries.push(qSo);
    }

    // Query 3: active unfinished orders for this vendor (fallback when SO/MO not on SJ)
    if (scopedVendorId || soCandidates.size === 0) {
      let qActive = supabaseServer
        .from('wip_orders')
        .select(selectCols)
        .eq('is_active', true)
        .neq('mo_state', 'done')
        .order('id', { ascending: false })
        .limit(350);
      if (scopedVendorId) qActive = qActive.eq('vendor_id', scopedVendorId);
      queries.push(qActive);
    }

    const results = await Promise.all(queries);
    for (const res of results) {
      if (res?.error) {
        console.warn('[sjOcrService] Candidate query warning:', res.error.message);
      }
      for (const row of res?.data || []) {
        candidateMap.set(row.id, row);
      }
    }
  }

  const candidates = Array.from(candidateMap.values()).map((o) => {
    const { base, color } = extractProductColorAndBase(o.product_name);
    return {
      ...o,
      _moNorm: normalizeMoName(o.mo_name),
      _soNorm: normalizeSoKey(o.sales_order),
      _colorTokens: tokenizeText(color),
      _baseTokens: tokenizeText(base),
      _allTokens: tokenizeText(o.product_name),
      _isDone: o.mo_state === 'done'
    };
  });

  const usedOrderIds = new Set();

  const matchedItems = (extracted.items || []).map((item) => {
    if (targetOrderId && candidates.length === 1) {
      const only = candidates[0];
      return {
        ...item,
        matched_order_id: only.id,
        matched_mo_name: only.mo_name,
        matched_sales_order: only.sales_order,
        matched_product_name: only.product_name,
        matched_qty_spk: only.qty_spk,
        matched_mo_state: only.mo_state,
        confidence: 'target_order',
        match_reason: 'SPK yang sedang dibuka'
      };
    }

    const itemMoNorm = normalizeMoName(item.mo_name);
    const itemSoNorm = normalizeSoKey(item.sales_order || extracted.sales_order);
    const itemColorTokens = tokenizeText(item.warna);
    const itemArtTokens = tokenizeText(item.artikel);

    let best = null;
    let bestScore = 0;
    let bestConfidence = 'unmatched';
    let bestReason = 'Belum cocok — pilih SPK manual';

    // Tier 1: Exact MO name match (or open backorder child of that SPK Induk)
    if (itemMoNorm) {
      const exactMo =
        candidates.find((c) => c._moNorm === itemMoNorm) ||
        candidates.find((c) => c._moNorm.startsWith(`${itemMoNorm}-`) && !c._isDone) ||
        candidates.find((c) => c._moNorm.startsWith(`${itemMoNorm}-`));
      if (exactMo) {
        best = exactMo;
        bestScore = 1000;
        bestConfidence = 'exact_mo';
        bestReason = `Cocok No. MO (${exactMo.mo_name})`;
      }
    }

    // Tier 2 & 3: Score by SO + Color + Artikel
    if (!best && (itemColorTokens.length > 0 || itemArtTokens.length > 0)) {
      for (const cand of candidates) {
        let score = 0;
        const soMatches = Boolean(itemSoNorm && cand._soNorm && cand._soNorm === itemSoNorm);
        if (soMatches) score += 60;

        // Color overlap
        let colorOverlap = 0;
        let colorExact = false;
        if (itemColorTokens.length > 0 && cand._colorTokens.length > 0) {
          const candColorSet = new Set(cand._colorTokens);
          colorOverlap = itemColorTokens.filter((t) => candColorSet.has(t)).length;
          colorExact =
            colorOverlap === itemColorTokens.length &&
            colorOverlap === cand._colorTokens.length;
        }
        // Also check itemColorTokens inside all product tokens
        const allSet = new Set(cand._allTokens);
        const colorInAll = itemColorTokens.filter((t) => allSet.has(t)).length;

        if (colorExact) {
          score += 55;
        } else if (colorOverlap > 0) {
          score += Math.round((colorOverlap / Math.max(itemColorTokens.length, cand._colorTokens.length)) * 45);
        } else if (colorInAll > 0 && itemColorTokens.length > 0) {
          score += Math.round((colorInAll / itemColorTokens.length) * 30);
        }

        // Artikel overlap
        if (itemArtTokens.length > 0) {
          const artHits = itemArtTokens.filter((t) => allSet.has(t)).length;
          score += Math.round((artHits / itemArtTokens.length) * 25);
        }

        // Prefer open (not done) orders & avoid reusing already-matched order
        if (!cand._isDone) score += 6;
        if (usedOrderIds.has(cand.id)) score -= 25;

        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }

      if (best && bestScore >= 90) {
        bestConfidence = 'so_color';
        bestReason = 'Cocok Sales Order & Warna';
      } else if (best && bestScore >= 55) {
        bestConfidence = 'artikel_color';
        bestReason = 'Perkiraan Artikel/Warna — harap cek';
      } else {
        best = null;
      }
    }

    if (best) {
      usedOrderIds.add(best.id);
      return {
        ...item,
        matched_order_id: best.id,
        matched_mo_name: best.mo_name,
        matched_sales_order: best.sales_order,
        matched_product_name: best.product_name,
        matched_qty_spk: best.qty_spk,
        matched_mo_state: best.mo_state,
        confidence: bestConfidence,
        match_reason: bestReason
      };
    }

    return {
      ...item,
      matched_order_id: null,
      matched_mo_name: null,
      matched_sales_order: null,
      matched_product_name: null,
      matched_qty_spk: null,
      matched_mo_state: null,
      confidence: 'unmatched',
      match_reason: bestReason
    };
  });

  // Determine the dominant matched Sales Order (canonical Odoo name)
  const matchedSos = matchedItems.map((i) => i.matched_sales_order).filter(Boolean);
  const resolvedSalesOrder =
    matchedSos[0] ||
    candidates.find((c) => c._soNorm === normalizeSoKey(extracted.sales_order))?.sales_order ||
    extracted.sales_order ||
    null;

  // Return lightweight candidate list for dropdown manual correction
  const candidateOrders = candidates
    .sort((a, b) => {
      if (a._isDone !== b._isDone) return a._isDone ? 1 : -1;
      return String(a.mo_name || '').localeCompare(String(b.mo_name || ''));
    })
    .slice(0, 200)
    .map((c) => ({
      id: c.id,
      mo_name: c.mo_name,
      sales_order: c.sales_order,
      product_name: c.product_name,
      qty_spk: c.qty_spk,
      mo_state: c.mo_state,
      vendor_id: c.vendor_id
    }));

  return {
    ...extracted,
    resolved_sales_order: resolvedSalesOrder,
    items: matchedItems,
    candidate_orders: candidateOrders
  };
}
