/* =====================================================================
   KESTIA TEAM — SHOPPING MANAGEMENT MODULE (shopping.js)
   Modular, mobile-first, PHP (₱) currency, compact 40+ item view,
   full offline purchase/claim/request queue + auto-sync + Realtime.
   ===================================================================== */
(function(){
  const CACHE_KEY = 'kestia_shopping_cache_v1';
  const OUTBOX_KEY = 'kestia_shopping_outbox_v1';
  const DEPTS = ['Kitchen', 'Bar', 'Household', 'FOH', 'Maintenance', 'Other'];
  const UNITS = ['pcs','kg','g','L','ml','pack','box','bottle','can','jar','bag','bunch','tray','case','roll'];

  const UNIT_MAP = {
    kg:'kg', kgs:'kg', kilo:'kg', kilos:'kg', kilogram:'kg', kilograms:'kg',
    g:'g', gr:'g', gram:'g', grams:'g',
    l:'L', lt:'L', ltr:'L', liter:'L', liters:'L', litre:'L', litres:'L',
    ml:'ml',
    pack:'pack', packs:'pack', pkt:'pack', pkts:'pack', packet:'pack', packets:'pack',
    box:'box', boxes:'box',
    bottle:'bottle', bottles:'bottle', btl:'bottle', btls:'bottle',
    can:'can', cans:'can',
    jar:'jar', jars:'jar',
    bag:'bag', bags:'bag',
    bunch:'bunch', bunches:'bunch',
    tray:'tray', trays:'tray',
    case:'case', cases:'case',
    roll:'roll', rolls:'roll',
    pc:'pcs', pcs:'pcs', piece:'pcs', pieces:'pcs', unit:'pcs', units:'pcs', buc:'pcs'
  };

  const shop = {
    subTab: 'consolidated', // 'consolidated' | 'requests' | 'history'
    search: '',
    filter: 'all', // 'all' | 'unclaimed' | 'mine' | 'Kitchen' | 'Bar' | 'Household'
    historySearch: '',
    historyDept: 'ALL',
    expanded: {},
    products: [],
    requests: [],
    items: [],
    purchases: [],
    comments: [],
    audit: [],
    outbox: [],
    syncingOutbox: false,
    loaded: false,
    realtimeChannel: null,
    rtTimer: null,
    highlightReqId: null,
    draftItems: [],
    editDraft: null
  };

  /* ===== HELPERS ===== */
  const sEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'));
  function fmtPHP(n){
    const num = Number(n);
    if (!isFinite(num)) return '₱0.00';
    return '₱' + num.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtQty(n){
    const num = Number(n);
    if (!isFinite(num)) return '0';
    return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(3)));
  }
  function fmtDateShort(iso){
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function fmtDateTime(iso){
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  function normKey(name){
    return String(name || '').toLowerCase().replace(/^of\s+/i, '').replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function titleCase(s){
    const t = String(s || '').trim().replace(/\s+/g, ' ');
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
  }
  function genOpId(prefix){
    return (prefix || 'op') + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  }
  function currentActor(){
    try {
      const emp = (typeof getEmp === 'function' && typeof state === 'object') ? getEmp(state.actingUserId) : null;
      if (emp && emp.id) return emp;
    } catch(e){}
    return { id: 'emp-1', name: 'Team', role: 'Staff', is_manager: false };
  }
  function actorIsMgr(){
    try { return typeof isMgr === 'function' ? isMgr() : !!currentActor().is_manager; } catch(e){ return false; }
  }
  function isNetworkErr(err){
    if (!navigator.onLine) return true;
    const msg = String((err && (err.message || err.details || err)) || '').toLowerCase();
    return msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('network request failed') || msg.includes('load failed') || msg.includes('offline');
  }
  function notifyBanner(msg){
    if (typeof setSyncWarn === 'function') setSyncWarn(msg);
  }
  function triggerRender(){
    if (typeof render === 'function') render();
  }

  /* ===== NATURAL-TEXT PARSER ===== */
  function parseShoppingText(rawText){
    const lines = String(rawText || '').split('\n').map(l => l.trim()).filter(Boolean);
    const out = [];
    for (const raw of lines) {
      const clean = raw.replace(/^[-*•]\s*/, '').replace(/^\d+[.)]\s+(?=\d)/, '').trim();
      if (!clean) continue;
      let qty = 1, unit = 'pcs', name = clean;

      // Pattern A: "2 kg potatoes", "1 pack of butter", "3x packs butter"
      let m = clean.match(/^(\d+(?:[.,]\d+)?)\s*(?:x\s*)?([a-zA-Z]+)?\s+(?:of\s+)?(.+)$/i);
      if (m) {
        const q = parseFloat(m[1].replace(',', '.'));
        const mapped = m[2] ? UNIT_MAP[m[2].toLowerCase()] : null;
        if (isFinite(q) && q > 0) {
          qty = q;
          if (mapped) {
            unit = mapped;
            name = m[3];
          } else {
            unit = 'pcs';
            name = (m[2] ? m[2] + ' ' : '') + m[3];
          }
        }
      } else {
        // Pattern B: attached unit like "1L oil", "500g garlic"
        m = clean.match(/^(\d+(?:[.,]\d+)?)([a-zA-Z]+)\s+(?:of\s+)?(.+)$/i);
        if (m && UNIT_MAP[m[2].toLowerCase()]) {
          const q = parseFloat(m[1].replace(',', '.'));
          if (isFinite(q) && q > 0) {
            qty = q;
            unit = UNIT_MAP[m[2].toLowerCase()];
            name = m[3];
          }
        } else {
          // Pattern C: trailing qty + unit like "potatoes 2 kg" or "oil 2L"
          m = clean.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)?$/i);
          if (m) {
            const q = parseFloat(m[2].replace(',', '.'));
            const mapped = m[3] ? UNIT_MAP[m[3].toLowerCase()] : null;
            if (isFinite(q) && q > 0 && (mapped || !m[3])) {
              qty = q;
              unit = mapped || 'pcs';
              name = m[1];
            }
          }
        }
      }

      name = titleCase(name.replace(/^of\s+/i, '').trim());
      if (!name) continue;
      out.push({
        product_name: name,
        product_key: normKey(name),
        qty: Math.round(qty * 1000) / 1000,
        unit
      });
    }
    return out;
  }
  window.parseShoppingText = parseShoppingText;

  /* ===== OFFLINE CACHE & OUTBOX PERSISTENCE ===== */
  function saveCache(){
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        products: shop.products,
        requests: shop.requests,
        items: shop.items,
        purchases: shop.purchases,
        comments: shop.comments,
        audit: shop.audit,
        savedAt: Date.now()
      }));
    } catch(e){}
  }
  function loadCache(){
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (Array.isArray(d.products)) shop.products = d.products;
        if (Array.isArray(d.requests)) shop.requests = d.requests;
        if (Array.isArray(d.items)) shop.items = d.items;
        if (Array.isArray(d.purchases)) shop.purchases = d.purchases;
        if (Array.isArray(d.comments)) shop.comments = d.comments;
        if (Array.isArray(d.audit)) shop.audit = d.audit;
      }
      const ob = localStorage.getItem(OUTBOX_KEY);
      if (ob) {
        const parsed = JSON.parse(ob);
        if (Array.isArray(parsed)) shop.outbox = parsed;
      }
    } catch(e){}
  }
  function saveOutbox(){
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(shop.outbox)); } catch(e){}
  }
  function enqueueOp(op){
    shop.outbox.push(op);
    saveOutbox();
    saveCache();
  }

  /* ===== PRODUCT & CONSOLIDATION LOOKUPS ===== */
  function findProduct(key, unit){
    return shop.products.find(p => p.product_key === key && p.unit === unit) || null;
  }
  function lastKnownPrice(key, unit){
    const p = findProduct(key, unit);
    return (p && p.last_unit_price != null && isFinite(Number(p.last_unit_price))) ? Number(p.last_unit_price) : null;
  }
  function getRequestById(id){
    return shop.requests.find(r => r.id === id) || null;
  }

  function getConsolidatedGroups(){
    const activeReqs = new Map();
    shop.requests.forEach(r => { if (r.status === 'active') activeReqs.set(r.id, r); });

    const map = new Map();
    shop.items.forEach(it => {
      const req = activeReqs.get(it.request_id);
      if (!req) return;
      if (it.status === 'purchased' || it.status === 'cancelled') return;
      const reqQty = Number(it.requested_qty) || 0;
      const purQty = Number(it.purchased_qty) || 0;
      const rem = Math.max(0, Math.round((reqQty - purQty) * 1000) / 1000);
      if (rem <= 0) return;

      const gk = it.product_key + '|' + it.unit;
      if (!map.has(gk)) {
        const lp = lastKnownPrice(it.product_key, it.unit);
        map.set(gk, {
          key: gk,
          product_key: it.product_key,
          product_name: it.product_name,
          unit: it.unit,
          total_requested: 0,
          total_purchased: 0,
          total_remaining: 0,
          est_unit_price: lp != null ? lp : (it.estimated_unit_price != null ? Number(it.estimated_unit_price) : null),
          items: [],
          depts: new Set(),
          claimers: new Set(),
          hasOfflinePending: false
        });
      }
      const g = map.get(gk);
      g.total_requested = Math.round((g.total_requested + reqQty) * 1000) / 1000;
      g.total_purchased = Math.round((g.total_purchased + purQty) * 1000) / 1000;
      g.total_remaining = Math.round((g.total_remaining + rem) * 1000) / 1000;
      g.items.push({ ...it, _req: req, _rem: rem });
      g.depts.add(req.department);
      if (it.claimed_by_name) g.claimers.add(it.claimed_by_name);
      if (it._offline) g.hasOfflinePending = true;
    });

    // Sort: My claims first, then unclaimed, then others' claims, alphabetically inside each
    const myName = currentActor().name;
    return Array.from(map.values()).sort((a, b) => {
      const rank = (g) => {
        const cl = Array.from(g.claimers);
        if (cl.length === 1 && cl[0] === myName) return 0;
        if (cl.length === 0) return 1;
        return 2;
      };
      const rDiff = rank(a) - rank(b);
      return rDiff !== 0 ? rDiff : a.product_name.localeCompare(b.product_name);
    });
  }

  function calcActiveTotals(){
    const activeIds = new Set(shop.requests.filter(r => r.status === 'active').map(r => r.id));
    let estTotal = 0, actualSpent = 0, estOfPurchased = 0;

    shop.items.forEach(it => {
      if (!activeIds.has(it.request_id) || it.status === 'cancelled') return;
      const p = lastKnownPrice(it.product_key, it.unit) ?? (it.estimated_unit_price != null ? Number(it.estimated_unit_price) : 0);
      estTotal += (Number(it.requested_qty) || 0) * p;
    });
    shop.purchases.forEach(pur => {
      if (!activeIds.has(pur.request_id)) return;
      const tot = Number(pur.total_price ?? (Number(pur.purchased_qty) * Number(pur.unit_price))) || 0;
      const ref = pur.estimated_unit_price != null ? Number(pur.estimated_unit_price) : Number(pur.unit_price);
      actualSpent += tot;
      estOfPurchased += (Number(pur.purchased_qty) || 0) * ref;
    });

    return {
      estTotal: Math.round(estTotal * 100) / 100,
      actualSpent: Math.round(actualSpent * 100) / 100,
      diff: Math.round((actualSpent - estOfPurchased) * 100) / 100
    };
  }

  /* ===== CLOUD SYNC, OUTBOX FLUSH & REALTIME ===== */
  async function flushShoppingOutbox(){
    if (!db || !navigator.onLine || shop.syncingOutbox || !shop.outbox.length) return;
    shop.syncingOutbox = true;
    let syncedCount = 0;
    const conflicts = [];

    try {
      while (shop.outbox.length > 0 && navigator.onLine) {
        const op = shop.outbox[0];
        let res;
        try {
          res = await db.rpc(op.rpc, op.params);
        } catch(netErr) {
          if (isNetworkErr(netErr)) break; // Still offline; keep remaining queue intact
          res = { error: netErr };
        }

        if (res.error) {
          if (isNetworkErr(res.error)) break;
          // Non-network validation/conflict error: drop from queue and report cleanly
          conflicts.push((op.label || op.rpc) + ': ' + (res.error.message || 'Rejected'));
          shop.outbox.shift();
          saveOutbox();
          continue;
        }

        const data = res.data;
        if (data && data.ok === false && data.conflict) {
          conflicts.push((op.label || op.rpc) + ': ' + (data.error || 'Conflict with another shopper'));
        } else {
          syncedCount++;
        }
        shop.outbox.shift();
        saveOutbox();
      }
    } finally {
      shop.syncingOutbox = false;
    }

    if (syncedCount > 0) {
      notifyBanner('☁️ Synced ' + syncedCount + ' offline shopping update' + (syncedCount > 1 ? 's' : ''));
      await syncShopping(true);
    }
    if (conflicts.length > 0) {
      alert('Offline sync notice:\n\n• ' + conflicts.join('\n• '));
      await syncShopping(true);
    }
  }
  window.flushShoppingOutbox = flushShoppingOutbox;

  async function syncShopping(skipFlush){
    if (!shop.loaded) {
      loadCache();
      shop.loaded = true;
    }
    if (!db || !navigator.onLine) return;
    if (!skipFlush && shop.outbox.length > 0) {
      await flushShoppingOutbox();
    }
    // If outbox still has unsynced local mutations, keep local optimistic view until flushed
    if (shop.outbox.length > 0) return;

    try {
      const [pRes, rRes, iRes, purRes, cRes, aRes] = await Promise.all([
        db.from('shopping_products').select('*').order('display_name', { ascending: true }),
        db.from('shopping_requests').select('*').order('created_at', { ascending: false }).limit(200),
        db.from('shopping_request_items').select('*').order('created_at', { ascending: true }).limit(1000),
        db.from('shopping_purchases').select('*').order('purchased_at', { ascending: false }).limit(1000),
        db.from('shopping_comments').select('*').order('created_at', { ascending: true }).limit(500),
        db.from('shopping_audit_logs').select('*').order('created_at', { ascending: false }).limit(500)
      ]);
      if (!pRes.error && Array.isArray(pRes.data)) shop.products = pRes.data;
      if (!rRes.error && Array.isArray(rRes.data)) shop.requests = rRes.data;
      if (!iRes.error && Array.isArray(iRes.data)) shop.items = iRes.data;
      if (!purRes.error && Array.isArray(purRes.data)) shop.purchases = purRes.data;
      if (!cRes.error && Array.isArray(cRes.data)) shop.comments = cRes.data;
      if (!aRes.error && Array.isArray(aRes.data)) shop.audit = aRes.data;
      saveCache();
      if (typeof state === 'object' && (state.activeTab === 'shopping' || state.activeTab === 'dashboard')) {
        triggerRender();
      }
    } catch(e){}
  }
  window.syncShopping = syncShopping;

  function initShoppingRealtime(){
    if (!db || shop.realtimeChannel) return;
    try {
      const schedule = () => {
        clearTimeout(shop.rtTimer);
        shop.rtTimer = setTimeout(() => { syncShopping(true); }, 350);
      };
      shop.realtimeChannel = db.channel('kestia-shopping-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_requests' }, schedule)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_request_items' }, schedule)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_purchases' }, schedule)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_comments' }, schedule)
        .subscribe();
    } catch(e){}
  }
  window.initShoppingRealtime = initShoppingRealtime;

  /* ===== OPTIMISTIC OFFLINE HELPERS ===== */
  function applyOfflinePurchase(productKey, unit, qty, unitPrice, note){
    const actor = currentActor();
    const now = new Date().toISOString();
    let left = Math.round(qty * 1000) / 1000;
    const activeIds = new Set(shop.requests.filter(r => r.status === 'active').map(r => r.id));
    const candidates = shop.items.filter(it =>
      activeIds.has(it.request_id) && it.product_key === productKey && it.unit === unit &&
      it.status !== 'purchased' && it.status !== 'cancelled' && (Number(it.requested_qty) - Number(it.purchased_qty)) > 0
    );
    const affectedReqs = new Set();

    for (const it of candidates) {
      if (left <= 0) break;
      const rem = Math.max(0, Math.round((Number(it.requested_qty) - Number(it.purchased_qty)) * 1000) / 1000);
      const take = Math.min(rem, left);
      it.purchased_qty = Math.round((Number(it.purchased_qty) + take) * 1000) / 1000;
      const remAfter = Math.max(0, Math.round((Number(it.requested_qty) - it.purchased_qty) * 1000) / 1000);
      it.status = remAfter <= 0 ? 'purchased' : 'partial';
      it.claimed_by_id = null;
      it.claimed_by_name = null;
      it._offline = true;

      shop.purchases.unshift({
        id: 'off-pur-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
        request_id: it.request_id,
        request_item_id: it.id,
        product_key: productKey,
        product_name: it.product_name,
        unit: it.unit,
        purchased_qty: take,
        unit_price: unitPrice,
        total_price: Math.round(take * unitPrice * 100) / 100,
        estimated_unit_price: lastKnownPrice(productKey, unit) ?? it.estimated_unit_price,
        shopper_id: actor.id,
        shopper_name: actor.name,
        market_note: note || null,
        purchased_at: now,
        _offline: true
      });
      affectedReqs.add(it.request_id);
      left = Math.round((left - take) * 1000) / 1000;
    }

    // Update cached reference price
    const existingProd = findProduct(productKey, unit);
    if (existingProd) {
      existingProd.last_unit_price = unitPrice;
      existingProd.last_purchased_at = now;
      existingProd.last_purchased_by = actor.name;
    } else {
      shop.products.push({
        id: 'off-prod-' + Date.now(),
        product_key: productKey,
        display_name: titleCase(productKey),
        unit,
        last_unit_price: unitPrice,
        last_purchased_at: now,
        last_purchased_by: actor.name
      });
    }

    // Optimistic auto-complete
    affectedReqs.forEach(reqId => {
      const rItems = shop.items.filter(i => i.request_id === reqId);
      if (rItems.length && rItems.every(i => i.status === 'purchased' || i.status === 'cancelled' || (Number(i.requested_qty) - Number(i.purchased_qty)) <= 0)) {
        const req = getRequestById(reqId);
        if (req) { req.status = 'completed'; req.completed_at = now; req.completed_by = actor.name; }
      }
    });
  }

  /* ===== ACTIONS ===== */
  window.setShopSubTab = function(t){ shop.subTab = t; triggerRender(); };
  window.setShopFilter = function(f){ shop.filter = f; triggerRender(); };
  window.setShopSearch = function(v){ shop.search = v; const list = document.getElementById('shop-cons-list'); if (list) list.innerHTML = renderConsolidatedRows(); };
  window.toggleShopExpand = function(key){ shop.expanded[key] = !shop.expanded[key]; triggerRender(); };

  window.openQuickShopModal = function(){
    const actor = currentActor();
    const defaultDept = DEPTS.includes(actor.station) ? actor.station : (actor.station === 'All' ? 'Kitchen' : 'Kitchen');
    shop.draftItems = [];
    const html = `<div>
      <label class="flbl">Department</label>
      <select id="sh-qr-dept" class="inp">${DEPTS.map(d => `<option${d === defaultDept ? ' selected' : ''}>${d}</option>`).join('')}</select>
      <label class="flbl">Paste or type items (one per line)</label>
      <textarea id="sh-qr-text" class="inp" rows="5" placeholder="1 pack of butter&#10;2 kg potatoes&#10;1 L oil&#10;3 kg onions" oninput="shopLiveParse()"></textarea>
      <div class="row" style="margin-bottom:6px">
        <span class="flbl" style="margin:0">Review &amp; Fix Extracted Items</span>
        <button type="button" class="btn btn-light" style="padding:5px 9px;font-size:11px" onclick="shopAddDraftLine()">+ Add Line</button>
      </div>
      <div id="sh-qr-preview"><div class="muted" style="padding:6px 0">Type lines above — product, quantity and unit will appear here.</div></div>
      <button type="button" class="btn btn-teal" style="width:100%;padding:12px;margin-top:8px" onclick="shopSubmitQuickRequest()">✓ Submit Shopping Request</button>
    </div>`;
    showModal('⚡ Quick Shopping Request', html);
  };

  window.shopLiveParse = function(){
    const raw = document.getElementById('sh-qr-text')?.value || '';
    shop.draftItems = parseShoppingText(raw);
    renderDraftItems();
  };

  window.shopAddDraftLine = function(){
    shop.draftItems.push({ product_name: '', product_key: '', qty: 1, unit: 'pcs' });
    renderDraftItems();
  };

  function renderDraftItems(){
    const box = document.getElementById('sh-qr-preview');
    if (!box) return;
    if (!shop.draftItems.length) {
      box.innerHTML = '<div class="muted" style="padding:6px 0">Type at least one product line above.</div>';
      return;
    }
    box.innerHTML = shop.draftItems.map((it, idx) => {
      const lp = lastKnownPrice(normKey(it.product_name), it.unit);
      return `<div class="shop-parse-row">
        <input type="text" placeholder="Product" value="${sEsc(it.product_name)}" oninput="window._shopDraftEdit(${idx},'name',this.value)">
        <input type="number" step="any" min="0.01" value="${it.qty}" oninput="window._shopDraftEdit(${idx},'qty',this.value)">
        <select onchange="window._shopDraftEdit(${idx},'unit',this.value)">${UNITS.map(u => `<option${u === it.unit ? ' selected' : ''}>${u}</option>`).join('')}</select>
        <button type="button" class="small-del" onclick="window._shopDraftDel(${idx})">✕</button>
      </div>` + (lp != null ? `<div class="muted" style="margin:-3px 0 6px 2px;color:#0d6868">↳ Last price: ${fmtPHP(lp)}/${sEsc(it.unit)} (Est. ${fmtPHP(lp * it.qty)})</div>` : '');
    }).join('');
  }

  window._shopDraftEdit = function(idx, field, val){
    const it = shop.draftItems[idx];
    if (!it) return;
    if (field === 'name') { it.product_name = val; it.product_key = normKey(val); }
    else if (field === 'qty') { it.qty = parseFloat(val) || 1; }
    else if (field === 'unit') { it.unit = val; renderDraftItems(); }
  };
  window._shopDraftDel = function(idx){
    shop.draftItems.splice(idx, 1);
    renderDraftItems();
  };

  window.shopSubmitQuickRequest = async function(){
    const valid = shop.draftItems
      .map(x => ({ product_name: titleCase(x.product_name), qty: Number(x.qty) || 0, unit: x.unit || 'pcs' }))
      .filter(x => x.product_name && x.qty > 0);
    if (!valid.length) { alert('Please enter at least one valid product and quantity.'); return; }

    const actor = currentActor();
    const dept = document.getElementById('sh-qr-dept')?.value || 'Kitchen';
    const rawText = document.getElementById('sh-qr-text')?.value || '';
    const opId = genOpId('req');
    const params = {
      p_actor_id: actor.id,
      p_department: dept,
      p_items: valid,
      p_raw_text: rawText,
      p_notes: null,
      p_client_op_id: opId
    };

    closeModal();

    if (!db || !navigator.onLine) {
      const now = new Date().toISOString();
      const exp = new Date(Date.now() + 90 * 86400000).toISOString();
      const tmpId = 'off-req-' + Date.now();
      shop.requests.unshift({
        id: tmpId, request_code: 'OFFLINE', requester_id: actor.id, requester_name: actor.name,
        department: dept, status: 'active', created_at: now, expires_at: exp, _offline: true
      });
      valid.forEach((it, i) => {
        const key = normKey(it.product_name);
        shop.items.push({
          id: 'off-it-' + Date.now() + '-' + i, request_id: tmpId,
          product_key: key, product_name: it.product_name, unit: it.unit,
          requested_qty: it.qty, purchased_qty: 0, estimated_unit_price: lastKnownPrice(key, it.unit),
          status: 'pending', claimed_by_id: null, claimed_by_name: null, _offline: true
        });
      });
      enqueueOp({ rpc: 'shopping_create_request', params, label: 'Create request (' + dept + ')' });
      notifyBanner('📡 Saved request offline · will sync when online');
      shop.subTab = 'consolidated';
      triggerRender();
      return;
    }

    try {
      const r = await db.rpc('shopping_create_request', params);
      if (r.error) throw r.error;
      notifyBanner('✓ Request ' + (r.data?.request_code || '') + ' submitted');
      shop.subTab = 'consolidated';
      await syncShopping(true);
    } catch(err) {
      if (isNetworkErr(err)) {
        enqueueOp({ rpc: 'shopping_create_request', params, label: 'Create request (' + dept + ')' });
        notifyBanner('📡 Connection lost · request queued for auto-sync');
      } else {
        alert('Could not create request: ' + (err.message || err));
      }
    }
  };

  window.shopClaimGroup = async function(productKey, unit){
    const actor = currentActor();
    const params = { p_product_key: productKey, p_unit: unit, p_actor_id: actor.id };

    if (!db || !navigator.onLine) {
      const activeIds = new Set(shop.requests.filter(r => r.status === 'active').map(r => r.id));
      shop.items.forEach(it => {
        if (activeIds.has(it.request_id) && it.product_key === productKey && it.unit === unit && !it.claimed_by_id && it.status !== 'purchased' && it.status !== 'cancelled') {
          it.claimed_by_id = actor.id; it.claimed_by_name = actor.name;
          if (it.status === 'pending') it.status = 'claimed';
          it._offline = true;
        }
      });
      enqueueOp({ rpc: 'shopping_claim_group', params, label: 'Claim ' + productKey });
      notifyBanner('📡 Claim saved offline · will sync');
      triggerRender();
      return;
    }

    try {
      const r = await db.rpc('shopping_claim_group', params);
      if (r.error) throw r.error;
      if (r.data && r.data.ok === false && r.data.conflict) {
        alert('Already handled by ' + r.data.claimed_by + '. Duplicate claim prevented.');
      }
      await syncShopping(true);
    } catch(err) {
      if (isNetworkErr(err)) {
        enqueueOp({ rpc: 'shopping_claim_group', params, label: 'Claim ' + productKey });
        notifyBanner('📡 Claim queued offline');
      } else {
        alert('Claim error: ' + (err.message || err));
      }
    }
  };

  window.shopReleaseGroup = async function(productKey, unit){
    const actor = currentActor();
    const params = { p_product_key: productKey, p_unit: unit, p_actor_id: actor.id };

    if (!db || !navigator.onLine) {
      shop.items.forEach(it => {
        if (it.product_key === productKey && it.unit === unit && (it.claimed_by_id === actor.id || actorIsMgr())) {
          it.claimed_by_id = null; it.claimed_by_name = null;
          it.status = Number(it.purchased_qty) > 0 ? 'partial' : 'pending';
          it._offline = true;
        }
      });
      enqueueOp({ rpc: 'shopping_release_group', params, label: 'Release ' + productKey });
      notifyBanner('📡 Release saved offline');
      triggerRender();
      return;
    }

    try {
      const r = await db.rpc('shopping_release_group', params);
      if (r.error) throw r.error;
      await syncShopping(true);
    } catch(err) {
      if (isNetworkErr(err)) {
        enqueueOp({ rpc: 'shopping_release_group', params, label: 'Release ' + productKey });
      } else {
        alert('Release error: ' + (err.message || err));
      }
    }
  };

  window.openShopReassignModal = function(productKey, unit){
    if (!actorIsMgr()) { alert('Only a Manager can reassign another shopper.'); return; }
    const g = getConsolidatedGroups().find(x => x.product_key === productKey && x.unit === unit);
    if (!g) return;
    const emps = (typeof state === 'object' && state.employees) ? state.employees : [];
    const html = `<div class="muted" style="margin-bottom:10px">Reassign <b>${sEsc(g.product_name)} (${fmtQty(g.total_remaining)} ${sEsc(g.unit)})</b> to:</div>` +
      emps.map(e => `<button class="ritem" style="width:100%;cursor:pointer" onclick="shopConfirmReassign('${sEsc(productKey)}','${sEsc(unit)}','${sEsc(e.id)}')"><div style="display:flex;align-items:center;gap:8px"><span class="av" style="background:${sEsc(e.color || '#0d6868')}">${sEsc(e.initials || '?')}</span><div style="text-align:left"><div style="font-weight:700;font-size:13px">${sEsc(e.name)}</div><div class="muted">${sEsc(e.role || '')}</div></div></div><b style="color:#0d6868;font-size:12px">Assign →</b></button>`).join('');
    showModal('🔄 Reassign Shopper', html);
  };

  window.shopConfirmReassign = async function(productKey, unit, targetId){
    closeModal();
    if (!db || !navigator.onLine) { alert('Reassigning another shopper requires an internet connection.'); return; }
    try {
      const r = await db.rpc('shopping_reassign_group', {
        p_product_key: productKey, p_unit: unit,
        p_new_shopper_id: targetId, p_actor_id: currentActor().id
      });
      if (r.error) throw r.error;
      notifyBanner('✓ Reassigned to ' + (r.data?.new_shopper || 'shopper'));
      await syncShopping(true);
    } catch(err) {
      alert('Reassign failed: ' + (err.message || err));
    }
  };

  window.openShopBuyModal = function(productKey, unit){
    const g = getConsolidatedGroups().find(x => x.product_key === productKey && x.unit === unit);
    if (!g) return;
    const actor = currentActor();
    const otherClaim = g.items.find(i => i.claimed_by_id && i.claimed_by_id !== actor.id);
    if (otherClaim && !actorIsMgr()) {
      alert('This item is currently handled by ' + otherClaim.claimed_by_name + '. Ask a Manager to reassign it.');
      return;
    }
    const refP = g.est_unit_price != null ? Number(g.est_unit_price) : null;
    const html = `<form onsubmit="shopSubmitPurchase(event,'${sEsc(productKey)}','${sEsc(unit)}')">
      <div class="card" style="background:#e6f2f2;border-color:#c5e0e0;padding:10px 12px;margin-bottom:10px">
        <div style="font-weight:800;font-size:15px">${sEsc(g.product_name)}</div>
        <div class="muted" style="color:#094d4d">Remaining: <b>${fmtQty(g.total_remaining)} ${sEsc(g.unit)}</b>${refP != null ? ' · Last price: <b>' + fmtPHP(refP) + '/' + sEsc(g.unit) + '</b>' : ' · No previous price'}</div>
        ${!navigator.onLine ? '<div style="margin-top:4px;font-size:11px;font-weight:700;color:#b45309">📡 Offline mode: purchase will save locally &amp; auto-sync</div>' : ''}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div>
          <label class="flbl">Bought Qty (${sEsc(g.unit)}) *</label>
          <input id="sh-buy-qty" class="inp" type="number" step="any" min="0.001" max="${g.total_remaining}" required value="${g.total_remaining}" oninput="shopUpdateBuyCalc(${g.total_remaining},${refP != null ? refP : 'null'},'${sEsc(g.unit)}')">
        </div>
        <div>
          <label class="flbl">Actual Price (₱/${sEsc(g.unit)}) *</label>
          <input id="sh-buy-price" class="inp" type="number" step="0.01" min="0" required placeholder="e.g. 165.00" value="${refP != null ? refP.toFixed(2) : ''}" oninput="shopUpdateBuyCalc(${g.total_remaining},${refP != null ? refP : 'null'},'${sEsc(g.unit)}')">
        </div>
      </div>
      <div id="sh-buy-calc" class="card" style="background:#faf9f5;padding:9px 11px;margin-bottom:10px;font-size:12.5px"></div>
      <label class="flbl">Market / Receipt Note (optional)</label>
      <input id="sh-buy-note" class="inp" placeholder="e.g., S&amp;R, wet market, SM...">
      <button type="submit" class="btn btn-green" style="width:100%;padding:12px">✓ Mark Purchased (${!navigator.onLine ? 'Save Offline' : 'Save'})</button>
    </form>`;
    showModal('🛍️ Record Purchase', html);
    shopUpdateBuyCalc(g.total_remaining, refP, g.unit);
  };

  window.shopUpdateBuyCalc = function(maxRem, refP, unit){
    const q = parseFloat(document.getElementById('sh-buy-qty')?.value || '0') || 0;
    const p = parseFloat(document.getElementById('sh-buy-price')?.value || '0') || 0;
    const box = document.getElementById('sh-buy-calc');
    if (!box) return;
    const tot = q * p;
    const remAfter = Math.max(0, Math.round((maxRem - q) * 1000) / 1000);
    const diff = (refP != null) ? (tot - q * refP) : null;
    box.innerHTML = `<div class="row"><span>Purchase Total:</span><b style="font-size:15px;color:#15803d">${fmtPHP(tot)}</b></div>` +
      (diff != null ? `<div class="row" style="margin-top:3px"><span class="muted">Vs. Last Price (${fmtPHP(refP)}):</span><b style="color:${diff > 0 ? '#b91c1c' : '#15803d'}">${diff >= 0 ? '+' : '-'}${fmtPHP(Math.abs(diff))}</b></div>` : '') +
      `<div style="margin-top:4px;font-size:11.5px;font-weight:700;color:${remAfter > 0 ? '#3730a3' : '#15803d'}">${remAfter > 0 ? '⚡ Partial purchase: ' + fmtQty(remAfter) + ' ' + sEsc(unit) + ' stays pending' : '✓ Completes remaining quantity'}</div>`;
  };

  window.shopSubmitPurchase = async function(ev, productKey, unit){
    ev.preventDefault();
    const qty = parseFloat(document.getElementById('sh-buy-qty')?.value || '0');
    const price = parseFloat(document.getElementById('sh-buy-price')?.value || '');
    const note = (document.getElementById('sh-buy-note')?.value || '').trim();
    if (!isFinite(qty) || qty <= 0) { alert('Enter a valid purchased quantity.'); return; }
    if (!isFinite(price) || price < 0) { alert('Enter the actual market price in PHP (₱).'); return; }

    const actor = currentActor();
    const opId = genOpId('buy');
    const params = {
      p_product_key: productKey,
      p_unit: unit,
      p_qty: qty,
      p_unit_price: price,
      p_actor_id: actor.id,
      p_market_note: note || null,
      p_client_op_id: opId
    };

    closeModal();

    if (!db || !navigator.onLine) {
      applyOfflinePurchase(productKey, unit, qty, price, note);
      enqueueOp({ rpc: 'shopping_record_purchase', params, label: 'Purchase ' + fmtQty(qty) + ' ' + unit + ' ' + productKey });
      notifyBanner('📡 Purchase saved offline · auto-syncs when online');
      triggerRender();
      return;
    }

    try {
      const r = await db.rpc('shopping_record_purchase', params);
      if (r.error) throw r.error;
      if (r.data && r.data.ok === false && r.data.conflict) {
        alert('Could not record purchase: ' + (r.data.error || 'Already purchased by another shopper.'));
        await syncShopping(true);
        return;
      }
      const completed = Array.isArray(r.data?.completed_requests) ? r.data.completed_requests : [];
      notifyBanner(completed.length
        ? ('✅ Bought · ' + completed.join(', ') + ' completed & moved to History')
        : ('✓ Recorded ' + fmtQty(qty) + ' ' + unit + ' · ' + fmtPHP(qty * price)));
      await syncShopping(true);
    } catch(err) {
      if (isNetworkErr(err)) {
        applyOfflinePurchase(productKey, unit, qty, price, note);
        enqueueOp({ rpc: 'shopping_record_purchase', params, label: 'Purchase ' + fmtQty(qty) + ' ' + unit + ' ' + productKey });
        notifyBanner('📡 Connection lost · purchase saved offline for auto-sync');
        triggerRender();
      } else {
        alert('Purchase failed: ' + (err.message || err));
      }
    }
  };

  /* ===== ASK / CLARIFY (reuses Tasks Q&A pattern) ===== */
  window.openShopQAModal = function(reqId){
    const req = getRequestById(reqId);
    if (!req) return;
    const list = shop.comments.filter(c => c.request_id === reqId);
    const thread = list.length
      ? `<div class="qa-thread" style="margin-bottom:10px"><div class="qa-thread-title">Q&amp;A (${list.length})</div>${list.map(c => `<div class="qa-msg"><div class="qa-meta"><b>${sEsc(c.sender_name)}</b> (${sEsc(c.sender_role || 'Staff')}) · ${sEsc(fmtDateTime(c.created_at))}</div><div class="qa-text">${sEsc(c.body)}</div></div>`).join('')}</div>`
      : '';
    showModal('❓ Clarify · ' + req.request_code,
      `<div class="card" style="margin-bottom:10px;padding:9px 11px"><b>${sEsc(req.request_code)}</b> · ${sEsc(req.department)} · by ${sEsc(req.requester_name)}</div>` +
      thread +
      `<form onsubmit="shopSendComment(event,'${sEsc(reqId)}')"><textarea id="sh-qa-inp" class="inp" rows="3" required placeholder="Ask about brand, size, urgency..."></textarea><button type="submit" class="btn btn-teal" style="width:100%;padding:11px">💬 Post Clarification</button></form>`
    );
  };

  window.shopSendComment = async function(ev, reqId){
    ev.preventDefault();
    const txt = (document.getElementById('sh-qa-inp')?.value || '').trim();
    if (!txt) return;
    const actor = currentActor();
    const opId = genOpId('cmt');
    const params = { p_request_id: reqId, p_actor_id: actor.id, p_body: txt, p_item_id: null, p_client_op_id: opId };
    closeModal();

    if (!db || !navigator.onLine) {
      shop.comments.push({ id: 'off-c-' + Date.now(), request_id: reqId, sender_id: actor.id, sender_name: actor.name, sender_role: actor.role, body: txt, created_at: new Date().toISOString(), _offline: true });
      enqueueOp({ rpc: 'shopping_add_comment', params, label: 'Clarification comment' });
      notifyBanner('📡 Comment saved offline · will sync');
      triggerRender();
      return;
    }

    try {
      const r = await db.rpc('shopping_add_comment', params);
      if (r.error) throw r.error;
      await syncShopping(true);
    } catch(err) {
      if (isNetworkErr(err)) {
        enqueueOp({ rpc: 'shopping_add_comment', params, label: 'Clarification comment' });
        notifyBanner('📡 Comment queued offline');
      } else {
        alert('Comment error: ' + (err.message || err));
      }
    }
  };

  /* ===== EDIT REQUEST (with Immutable Purchase Protection + Audit Log) ===== */
  window.openShopEditModal = function(reqId){
    const req = getRequestById(reqId);
    if (!req) return;
    const actor = currentActor();
    if (!actorIsMgr() && req.requester_id !== actor.id) {
      alert('Only the requester (' + req.requester_name + ') or a Manager can edit this request.');
      return;
    }
    if (!navigator.onLine) { alert('Editing requests requires an internet connection.'); return; }
    const rItems = shop.items.filter(i => i.request_id === reqId).map(i => ({ ...i, _removed: false }));
    shop.editDraft = { reqId, code: req.request_code, department: req.department, items: rItems, added: [] };
    renderShopEditModal();
  };

  function renderShopEditModal(){
    const ed = shop.editDraft;
    if (!ed) return;
    let body = `<form onsubmit="shopSaveEdit(event)">
      <label class="flbl">Department</label>
      <select class="inp" onchange="window._shopEditDept(this.value)">${DEPTS.map(d => `<option${d === ed.department ? ' selected' : ''}>${d}</option>`).join('')}</select>
      <label class="flbl">Items (completed purchases are locked &amp; preserved)</label>`;

    ed.items.forEach((it, idx) => {
      if (it._removed) return;
      const bought = Number(it.purchased_qty) || 0;
      body += `<div class="card" style="padding:8px 10px;margin-bottom:7px;background:#faf9f5">
        <div class="shop-parse-row" style="margin-bottom:0">
          <input type="text" value="${sEsc(it.product_name)}" ${bought > 0 ? 'disabled' : ''} oninput="window._shopEditItem(${idx},'product_name',this.value)">
          <input type="number" step="any" min="${Math.max(0.001, bought)}" value="${it.requested_qty}" oninput="window._shopEditItem(${idx},'requested_qty',this.value)">
          <select ${bought > 0 ? 'disabled' : ''} onchange="window._shopEditItem(${idx},'unit',this.value)">${UNITS.map(u => `<option${u === it.unit ? ' selected' : ''}>${u}</option>`).join('')}</select>
          ${bought > 0 ? '<span class="muted" title="Already purchased">🔒</span>' : `<button type="button" class="small-del" onclick="window._shopEditRemove(${idx})">✕</button>`}
        </div>
        ${bought > 0 ? `<div class="muted" style="margin-top:4px;color:#15803d">Already purchased: ${fmtQty(bought)} ${sEsc(it.unit)} (minimum qty ${fmtQty(bought)})</div>` : ''}
      </div>`;
    });

    ed.added.forEach((it, idx) => {
      body += `<div class="shop-parse-row">
        <input type="text" placeholder="New product" value="${sEsc(it.product_name)}" oninput="window._shopEditAdded(${idx},'product_name',this.value)">
        <input type="number" step="any" min="0.001" value="${it.qty}" oninput="window._shopEditAdded(${idx},'qty',this.value)">
        <select onchange="window._shopEditAdded(${idx},'unit',this.value)">${UNITS.map(u => `<option${u === it.unit ? ' selected' : ''}>${u}</option>`).join('')}</select>
        <button type="button" class="small-del" onclick="window._shopEditAddedDel(${idx})">✕</button>
      </div>`;
    });

    body += `<button type="button" class="btn btn-light" style="width:100%;margin:4px 0 10px" onclick="window._shopEditAddRow()">+ Add Product</button>
      <button type="submit" class="btn btn-teal" style="width:100%;padding:11px;margin-bottom:8px">✓ Save Changes &amp; Log Audit</button>
      <button type="button" class="btn btn-gray" style="width:100%;padding:10px;color:#b91c1c" onclick="shopCancelRequest('${sEsc(ed.reqId)}')">Resolve / Close Remaining Items</button>
    </form>`;
    showModal('✎ Edit ' + ed.code, body);
  }

  window._shopEditDept = (v) => { if (shop.editDraft) shop.editDraft.department = v; };
  window._shopEditItem = (idx, f, v) => {
    if (!shop.editDraft || !shop.editDraft.items[idx]) return;
    shop.editDraft.items[idx][f] = f === 'requested_qty' ? (parseFloat(v) || 0) : v;
  };
  window._shopEditRemove = (idx) => {
    if (!shop.editDraft || !shop.editDraft.items[idx]) return;
    shop.editDraft.items[idx]._removed = true;
    renderShopEditModal();
  };
  window._shopEditAddRow = () => {
    if (!shop.editDraft) return;
    shop.editDraft.added.push({ product_name: '', qty: 1, unit: 'pcs' });
    renderShopEditModal();
  };
  window._shopEditAdded = (idx, f, v) => {
    if (!shop.editDraft || !shop.editDraft.added[idx]) return;
    shop.editDraft.added[idx][f] = f === 'qty' ? (parseFloat(v) || 1) : v;
  };
  window._shopEditAddedDel = (idx) => {
    if (!shop.editDraft) return;
    shop.editDraft.added.splice(idx, 1);
    renderShopEditModal();
  };

  window.shopSaveEdit = async function(ev){
    ev.preventDefault();
    const ed = shop.editDraft;
    if (!ed || !db) return;
    const edits = ed.items.filter(i => !i._removed).map(i => ({
      id: i.id,
      product_name: titleCase(i.product_name),
      unit: i.unit,
      requested_qty: Number(i.requested_qty)
    }));
    const removedIds = ed.items.filter(i => i._removed).map(i => i.id);
    const added = ed.added
      .map(a => ({ product_name: titleCase(a.product_name), qty: Number(a.qty) || 0, unit: a.unit || 'pcs' }))
      .filter(a => a.product_name && a.qty > 0);

    try {
      const r = await db.rpc('shopping_edit_request', {
        p_request_id: ed.reqId,
        p_actor_id: currentActor().id,
        p_department: ed.department,
        p_edits: edits,
        p_added_items: added,
        p_removed_item_ids: removedIds
      });
      if (r.error) throw r.error;
      shop.editDraft = null;
      closeModal();
      notifyBanner('✓ Request updated (' + (r.data?.changes || 0) + ' change(s) audited)');
      await syncShopping(true);
    } catch(err) {
      alert('Edit error: ' + (err.message || err));
    }
  };

  window.shopCancelRequest = async function(reqId){
    if (!confirm('Close remaining unpurchased items and move this request to History? (Completed purchases are preserved.)')) return;
    try {
      const r = await db.rpc('shopping_cancel_request', {
        p_request_id: reqId,
        p_actor_id: currentActor().id,
        p_reason: 'Resolved manually'
      });
      if (r.error) throw r.error;
      closeModal();
      notifyBanner('✓ Moved to Shopping History');
      await syncShopping(true);
    } catch(err) {
      alert('Could not close request: ' + (err.message || err));
    }
  };

  /* ===== DETAILS, PURCHASE HISTORY & AUDIT MODAL ===== */
  window.openShopAuditModal = function(reqId){
    const req = getRequestById(reqId);
    if (!req) return;
    const purs = shop.purchases.filter(p => p.request_id === reqId);
    const logs = shop.audit.filter(a => a.request_id === reqId);
    const actualTot = purs.reduce((s, p) => s + (Number(p.total_price ?? (p.purchased_qty * p.unit_price)) || 0), 0);

    let html = `<div class="card" style="background:#faf9f5;padding:10px 12px;font-size:12px">
      <div><b>${sEsc(req.request_code)}</b> · <span class="b b-prog" style="margin-top:0">${sEsc(req.department)}</span> <span class="b ${req.status === 'completed' ? 'b-done' : req.status === 'cancelled' ? 'b-open' : 'b-ass'}" style="margin-top:0">${sEsc(req.status)}</span></div>
      <div class="muted" style="margin-top:4px">Requested by <b>${sEsc(req.requester_name)}</b> · Created ${sEsc(fmtDateTime(req.created_at))}</div>
      <div class="muted" style="margin-top:2px;color:#b45309">🗑️ Scheduled deletion: <b>${sEsc(fmtDateShort(req.expires_at))}</b> (3-month retention)</div>
      ${actualTot > 0 ? `<div style="margin-top:4px;font-weight:800;color:#15803d">Actual Spent: ${fmtPHP(actualTot)}</div>` : ''}
    </div>`;

    html += `<div class="flbl" style="margin-top:8px">🛍️ Purchase Ledger (Immutable)</div>`;
    if (!purs.length) {
      html += `<div class="muted" style="margin-bottom:10px">No purchases recorded for this request.</div>`;
    } else {
      html += purs.map(p => `<div class="shop-audit-row purchase">
        <div><b>${sEsc(p.product_name)}</b>: ${fmtQty(p.purchased_qty)} ${sEsc(p.unit)} @ ${fmtPHP(p.unit_price)} = <b>${fmtPHP(p.total_price ?? (p.purchased_qty * p.unit_price))}</b></div>
        <div class="muted">Bought by ${sEsc(p.shopper_name)} · ${sEsc(fmtDateTime(p.purchased_at))}${p.market_note ? ' · ' + sEsc(p.market_note) : ''}</div>
      </div>`).join('');
    }

    html += `<div class="flbl" style="margin-top:10px">📋 Edit &amp; Activity Audit Trail</div>`;
    if (!logs.length) {
      html += `<div class="muted">No audit entries yet.</div>`;
    } else {
      html += logs.map(a => `<div class="shop-audit-row">
        <div><b>${sEsc(a.action.replace(/_/g, ' '))}</b>${a.field_name ? ' · ' + sEsc(a.field_name) : ''}</div>
        <div style="font-size:12px;color:#374151">${a.old_value != null ? sEsc(a.old_value) + ' → ' : ''}${sEsc(a.new_value || '')}</div>
        <div class="muted">${sEsc(a.actor_name)} · ${sEsc(fmtDateTime(a.created_at))}</div>
      </div>`).join('');
    }

    showModal('📋 Details & Audit · ' + req.request_code, html);
  };

  /* ===== WHATSAPP SHARING (Consolidated List + Individual Request) ===== */
  window.shareConsolidatedShoppingWA = function(){
    const groups = getConsolidatedGroups();
    if (!groups.length) { alert('No active items to share.'); return; }
    const totals = calcActiveTotals();
    const tName = (typeof state === 'object' && state.teamName) ? state.teamName : 'Kestia Team';
    const lines = [
      '🛒 *' + tName + ' — Shopping List*',
      groups.length + ' products · Est. ' + fmtPHP(totals.estTotal),
      ''
    ];
    groups.forEach(g => {
      const est = g.est_unit_price != null ? (' (~' + fmtPHP(g.total_remaining * g.est_unit_price) + ')') : '';
      const cl = g.claimers.size ? (' [' + Array.from(g.claimers).join(', ') + ']') : '';
      lines.push('☐ ' + g.product_name + ': *' + fmtQty(g.total_remaining) + ' ' + g.unit + '*' + est + cl);
    });
    lines.push('', 'Open in app:', location.origin + location.pathname + '?shopping=list');
    window.open('https://wa.me/?text=' + encodeURIComponent(lines.join('\n')), '_blank');
  };

  window.shareShopRequestWA = function(reqId){
    const req = getRequestById(reqId);
    if (!req) return;
    const rItems = shop.items.filter(i => i.request_id === reqId);
    const tName = (typeof state === 'object' && state.teamName) ? state.teamName : 'Kestia Team';
    const lines = [
      '🛒 *' + tName + ' — ' + req.request_code + ' (' + req.department + ')*',
      'Requested by: ' + req.requester_name,
      ''
    ];
    rItems.forEach(i => {
      const bought = Number(i.purchased_qty) || 0;
      const statusTxt = bought >= Number(i.requested_qty) ? '✓ bought' : (bought > 0 ? (fmtQty(bought) + '/' + fmtQty(i.requested_qty) + ' bought') : 'pending');
      lines.push('• ' + i.product_name + ': ' + fmtQty(i.requested_qty) + ' ' + i.unit + ' (' + statusTxt + ')');
    });
    lines.push('', 'Open in app:', location.origin + location.pathname + '?shopping=' + encodeURIComponent(req.id));
    window.open('https://wa.me/?text=' + encodeURIComponent(lines.join('\n')), '_blank');
  };

  /* ===== COMPACT CONSOLIDATED ROWS (40+ PRODUCT FRIENDLY) ===== */
  function renderConsolidatedRows(){
    const groups = getConsolidatedGroups();
    const q = (shop.search || '').trim().toLowerCase();
    const myName = currentActor().name;
    const mgr = actorIsMgr();

    const filtered = groups.filter(g => {
      if (shop.filter === 'unclaimed' && g.claimers.size > 0) return false;
      if (shop.filter === 'mine' && !(g.claimers.size === 1 && g.claimers.has(myName))) return false;
      if (DEPTS.includes(shop.filter) && !g.depts.has(shop.filter)) return false;
      if (q && !g.product_name.toLowerCase().includes(q) && !g.unit.toLowerCase().includes(q) && !Array.from(g.depts).some(d => d.toLowerCase().includes(q))) return false;
      return true;
    });

    if (!filtered.length) {
      return '<div class="card" style="text-align:center;color:#6b7280;font-size:13px;padding:18px">' +
        (groups.length ? 'No items match this filter.' : '✓ Active shopping list is clear! Completed requests are in History.') +
        '</div>';
    }

    return '<div class="shop-compact-list">' + filtered.map(g => {
      const claimers = Array.from(g.claimers);
      const isMine = claimers.length === 1 && claimers[0] === myName;
      const isOther = claimers.length > 0 && !isMine;
      const exp = !!shop.expanded[g.key];
      const estStr = g.est_unit_price != null ? (fmtPHP(g.total_remaining * g.est_unit_price) + ' est') : 'No ref ₱';

      let rowCls = 'shop-row';
      if (isMine) rowCls += ' is-mine';
      else if (isOther) rowCls += ' is-other';
      else if (g.total_purchased > 0) rowCls += ' is-partial';

      let actionBtn = '';
      if (!claimers.length) {
        actionBtn = `<button type="button" class="shop-mini-btn" title="Claim item" onclick="event.stopPropagation();shopClaimGroup('${sEsc(g.product_key)}','${sEsc(g.unit)}')">✋</button>`;
      } else if (isMine) {
        actionBtn = `<button type="button" class="shop-mini-btn active" title="Release claim" onclick="event.stopPropagation();shopReleaseGroup('${sEsc(g.product_key)}','${sEsc(g.unit)}')">✕</button>`;
      } else if (mgr) {
        actionBtn = `<button type="button" class="shop-mini-btn" title="Reassign shopper" onclick="event.stopPropagation();openShopReassignModal('${sEsc(g.product_key)}','${sEsc(g.unit)}')">🔄</button>`;
      }

      const buyBtn = (!isOther || mgr)
        ? `<button type="button" class="shop-chk-btn" title="Mark bought / partial" onclick="event.stopPropagation();openShopBuyModal('${sEsc(g.product_key)}','${sEsc(g.unit)}')">✓</button>`
        : `<span class="shop-chk-btn locked" title="Handled by ${sEsc(claimers.join(', '))}">🔒</span>`;

      let detail = '';
      if (exp) {
        detail = `<div class="shop-sources">` +
          g.items.map(it => `<div class="shop-src-line">
            <span><b>${sEsc(it._req.requester_name)}</b> (${sEsc(it._req.department)}) · <span class="muted">${sEsc(it._req.request_code)}</span></span>
            <span><b>${fmtQty(it._rem)} ${sEsc(it.unit)}</b>${Number(it.purchased_qty) > 0 ? ` <span class="muted">(${fmtQty(it.purchased_qty)} bought)</span>` : ''}</span>
          </div>`).join('') +
          `</div>`;
      }

      return `<div class="${rowCls}">
        <div class="shop-row-main" onclick="toggleShopExpand('${sEsc(g.key)}')">
          ${buyBtn}
          <div class="shop-row-mid">
            <div class="shop-row-top">
              <span class="shop-prod">${sEsc(g.product_name)}</span>
              <span class="shop-qty">${fmtQty(g.total_remaining)} ${sEsc(g.unit)}</span>
            </div>
            <div class="shop-row-sub">
              <span>${sEsc(estStr)}</span>
              ${g.total_purchased > 0 ? `<span class="shop-tag ind">${fmtQty(g.total_purchased)} bought</span>` : ''}
              ${isMine ? '<span class="shop-tag mine">Mine</span>' : ''}
              ${isOther ? `<span class="shop-tag other">${sEsc(claimers.join(', '))}</span>` : ''}
              ${g.hasOfflinePending ? '<span class="shop-tag off">⏳ offline</span>' : ''}
              <span class="muted">${g.items.length > 1 ? g.items.length + ' reqs ' : ''}${exp ? '▲' : '▼'}</span>
            </div>
          </div>
          ${actionBtn}
        </div>
        ${detail}
      </div>`;
    }).join('') + '</div>';
  }

  /* ===== MAIN SHOPPING VIEW ===== */
  window.viewShopping = function(){
    if (!shop.loaded) { loadCache(); shop.loaded = true; }
    const groups = getConsolidatedGroups();
    const totals = calcActiveTotals();
    const activeReqs = shop.requests.filter(r => r.status === 'active');
    const histReqs = shop.requests.filter(r => r.status !== 'active');

    let h = `<div class="row" style="margin-bottom:6px">
      <div><h1 style="font-size:22px">Shopping</h1><div class="muted">${groups.length} active products · ${activeReqs.length} open requests</div></div>
      <button class="btn btn-teal" onclick="openQuickShopModal()">⚡ + Request</button>
    </div>`;

    if (!navigator.onLine || shop.outbox.length > 0) {
      h += `<div class="shop-offline-bar">
        <span>${!navigator.onLine ? '📡 Offline mode — check items off freely, auto-syncs online' : ('⏳ ' + shop.outbox.length + ' offline update' + (shop.outbox.length > 1 ? 's' : '') + ' waiting to sync')}</span>
        ${navigator.onLine && shop.outbox.length ? `<button class="btn btn-teal" style="padding:4px 8px;font-size:11px" onclick="flushShoppingOutbox()">Sync Now</button>` : ''}
      </div>`;
    }

    h += `<div class="pills" style="margin-bottom:10px">
      <button class="pill${shop.subTab === 'consolidated' ? ' active' : ''}" onclick="setShopSubTab('consolidated')">🛒 List (${groups.length})</button>
      <button class="pill${shop.subTab === 'requests' ? ' active' : ''}" onclick="setShopSubTab('requests')">📄 Requests (${activeReqs.length})</button>
      <button class="pill${shop.subTab === 'history' ? ' active' : ''}" onclick="setShopSubTab('history')">🗂️ History (${histReqs.length})</button>
    </div>`;

    if (shop.subTab === 'consolidated') {
      h += `<div class="shop-kpis">
        <div class="shop-kpi"><div class="kv teal-t">${fmtPHP(totals.estTotal)}</div><div class="kl">Est. Total</div></div>
        <div class="shop-kpi"><div class="kv green-t">${fmtPHP(totals.actualSpent)}</div><div class="kl">Actual Spent</div></div>
        <div class="shop-kpi"><div class="kv ${totals.diff > 0 ? 'red-t' : 'green-t'}">${totals.diff >= 0 ? '+' : '-'}${fmtPHP(Math.abs(totals.diff))}</div><div class="kl">Price Diff</div></div>
      </div>`;

      h += `<div style="display:flex;gap:6px;margin-bottom:8px">
        <input class="stock-search" style="margin:0;flex:1" placeholder="Search 40+ products..." value="${sEsc(shop.search)}" oninput="setShopSearch(this.value)">
        <button class="btn btn-light" style="padding:7px 10px;white-space:nowrap" onclick="shareConsolidatedShoppingWA()">📲 Share List</button>
      </div>`;

      h += `<div class="pills" style="margin-bottom:8px">`;
      [['all','All'],['unclaimed','Unclaimed'],['mine','My Claims'],['Kitchen','Kitchen'],['Bar','Bar'],['Household','Household']].forEach(f => {
        h += `<button class="pill${shop.filter === f[0] ? ' active' : ''}" onclick="setShopFilter('${f[0]}')">${f[1]}</button>`;
      });
      h += `</div>`;

      h += `<div id="shop-cons-list">${renderConsolidatedRows()}</div>`;
    } else if (shop.subTab === 'requests') {
      if (!activeReqs.length) {
        h += '<div class="card" style="text-align:center;color:#6b7280;font-size:13px">No open shopping requests. Tap <b>⚡ + Request</b> to create one.</div>';
      } else {
        let list = activeReqs.slice();
        if (shop.highlightReqId) {
          list.sort((a, b) => (a.id === shop.highlightReqId ? -1 : b.id === shop.highlightReqId ? 1 : 0));
        }
        list.forEach(req => {
          const rItems = shop.items.filter(i => i.request_id === req.id);
          const qas = shop.comments.filter(c => c.request_id === req.id);
          const doneCnt = rItems.filter(i => i.status === 'purchased').length;
          h += `<div class="card${req.id === shop.highlightReqId ? ' deep-highlight' : ''}">
            <div class="row">
              <div><b>${sEsc(req.request_code)}</b> <span class="b b-prog" style="margin-top:0">${sEsc(req.department)}</span></div>
              <span class="muted">${sEsc(fmtDateTime(req.created_at))}</span>
            </div>
            <div class="muted" style="margin-top:3px">By <b>${sEsc(req.requester_name)}</b> · ${doneCnt}/${rItems.length} bought · Auto-deletes ${sEsc(fmtDateShort(req.expires_at))}</div>
            <div class="shop-sources" style="margin-top:8px">
              ${rItems.map(i => `<div class="shop-src-line"><span>${sEsc(i.product_name)}</span><span><b>${fmtQty(i.requested_qty)} ${sEsc(i.unit)}</b>${Number(i.purchased_qty) > 0 ? ` <span style="color:#15803d">(${fmtQty(i.purchased_qty)} bought)</span>` : ''}</span></div>`).join('')}
            </div>
            ${qas.length ? `<div class="qa-thread"><div class="qa-thread-title">💬 Clarifications (${qas.length})</div>${qas.map(c => `<div class="qa-msg"><div class="qa-meta"><b>${sEsc(c.sender_name)}</b> · ${sEsc(fmtDateTime(c.created_at))}</div><div class="qa-text">${sEsc(c.body)}</div></div>`).join('')}</div>` : ''}
            <div class="acts">
              <button class="btn btn-ind" onclick="openShopQAModal('${sEsc(req.id)}')">${qas.length ? '💬 Reply / Q&A' : '❓ Ask / Clarify'}</button>
              <button class="btn btn-gray" onclick="openShopEditModal('${sEsc(req.id)}')">✎ Edit</button>
              <button class="btn btn-light" onclick="shareShopRequestWA('${sEsc(req.id)}')">📲 Share</button>
              <button class="btn btn-gray" onclick="openShopAuditModal('${sEsc(req.id)}')">📋 Audit</button>
            </div>
          </div>`;
        });
      }
    } else {
      // Shopping History
      const q = (shop.historySearch || '').trim().toLowerCase();
      const filtered = histReqs.filter(r => {
        if (shop.historyDept !== 'ALL' && r.department !== shop.historyDept) return false;
        if (!q) return true;
        const rItems = shop.items.filter(i => i.request_id === r.id);
        return (r.request_code || '').toLowerCase().includes(q) ||
          (r.requester_name || '').toLowerCase().includes(q) ||
          rItems.some(i => (i.product_name || '').toLowerCase().includes(q));
      });

      h += `<div style="display:flex;gap:6px;margin-bottom:10px">
        <input class="stock-search" style="margin:0;flex:1" placeholder="Search product, code, staff..." value="${sEsc(shop.historySearch)}" oninput="window._shopHistSearch(this.value)">
        <select class="inp" style="margin:0;width:110px;padding:7px" onchange="window._shopHistDept(this.value)">
          <option value="ALL"${shop.historyDept === 'ALL' ? ' selected' : ''}>All Depts</option>
          ${DEPTS.map(d => `<option value="${d}"${shop.historyDept === d ? ' selected' : ''}>${d}</option>`).join('')}
        </select>
      </div>`;

      if (!filtered.length) {
        h += '<div class="card" style="text-align:center;color:#6b7280;font-size:13px">No completed shopping records yet.</div>';
      } else {
        filtered.forEach(req => {
          const purs = shop.purchases.filter(p => p.request_id === req.id);
          const actual = purs.reduce((s, p) => s + (Number(p.total_price ?? (p.purchased_qty * p.unit_price)) || 0), 0);
          const est = purs.reduce((s, p) => s + (Number(p.purchased_qty) * Number(p.estimated_unit_price ?? p.unit_price)), 0);
          const diff = actual - est;
          h += `<div class="card" style="background:#faf9f5">
            <div class="row">
              <div><b>${sEsc(req.request_code)}</b> <span class="b ${req.status === 'completed' ? 'b-done' : 'b-open'}" style="margin-top:0">${sEsc(req.status)}</span> <span class="b b-st" style="margin-top:0">${sEsc(req.department)}</span></div>
              <b class="green-t">${fmtPHP(actual)}</b>
            </div>
            <div class="muted" style="margin-top:4px">By ${sEsc(req.requester_name)} · Created ${sEsc(fmtDateShort(req.created_at))}</div>
            <div class="muted" style="color:#b45309;margin-top:2px">🗑️ Auto-deletes ${sEsc(fmtDateShort(req.expires_at))} (3-month retention)</div>
            ${purs.length ? `<div class="muted" style="margin-top:3px">Est. ${fmtPHP(est)} · Actual ${fmtPHP(actual)} · Diff <b style="color:${diff > 0 ? '#b91c1c' : '#15803d'}">${diff >= 0 ? '+' : '-'}${fmtPHP(Math.abs(diff))}</b></div>` : ''}
            <div class="acts">
              <button class="btn btn-light" onclick="openShopAuditModal('${sEsc(req.id)}')">📋 Purchases &amp; Audit</button>
              <button class="btn btn-gray" onclick="shareShopRequestWA('${sEsc(req.id)}')">📲 Share</button>
            </div>
          </div>`;
        });
      }
    }

    return h;
  };

  window._shopHistSearch = (v) => { shop.historySearch = v; triggerRender(); };
  window._shopHistDept = (v) => { shop.historyDept = v; triggerRender(); };

  /* ===== DASHBOARD SUMMARY CARD & DEEP LINK HOOK ===== */
  window.renderDashboardShoppingCard = function(){
    if (!shop.loaded) { loadCache(); shop.loaded = true; }
    const groups = getConsolidatedGroups();
    const totals = calcActiveTotals();
    const qCnt = shop.outbox.length;
    return `<div class="card" style="border-left:4px solid #0d6868;cursor:pointer" onclick="switchTab('shopping')">
      <div class="row">
        <div>
          <div style="font-weight:800;font-size:14px">🛒 Shopping List</div>
          <div class="muted">${groups.length} product${groups.length === 1 ? '' : 's'} to buy · Est. <b>${fmtPHP(totals.estTotal)}</b>${qCnt ? ' · ⏳ ' + qCnt + ' offline' : ''}</div>
        </div>
        <button type="button" class="btn btn-teal" style="padding:6px 10px;font-size:11px">Open →</button>
      </div>
    </div>`;
  };

  window.getShoppingBadgeCount = function(){
    if (!shop.loaded) { loadCache(); shop.loaded = true; }
    return getConsolidatedGroups().length;
  };

  window.applyShoppingDeepLink = function(val){
    if (!val) return;
    if (val === 'list') {
      shop.subTab = 'consolidated';
      shop.highlightReqId = null;
    } else {
      shop.subTab = 'requests';
      shop.highlightReqId = val;
    }
  };

  /* ===== ONLINE / VISIBILITY AUTO-SYNC LISTENERS ===== */
  window.addEventListener('online', () => {
    notifyBanner('☁️ Back online — syncing shopping updates...');
    flushShoppingOutbox();
  });
  window.addEventListener('offline', () => {
    if (typeof state === 'object' && state.activeTab === 'shopping') triggerRender();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && navigator.onLine && shop.outbox.length > 0) {
      flushShoppingOutbox();
    }
  });

  loadCache();
  shop.loaded = true;
})();
