// Mohsin Garments POS — v1.5.0
// Sale (cash), items with size/color variants, categories, sales history + sales hisaab (charts), receipt print/share, barcode label (Zebra).
import { firebaseConfig, OWNER_EMAILS, SHOP_ID } from './config.js?v=1.5.0';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signInAnonymously, signOut } from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, getDoc, setDoc, deleteDoc, onSnapshot, runTransaction, query, where, orderBy, limit, getDocsFromServer, getDocsFromCache } from 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';

const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
let db;
try { db = initializeFirestore(fb, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch { db = initializeFirestore(fb, {}); }
const shop = () => doc(db, 'shops', SHOP_ID);
const col = name => collection(shop(), name);

const $ = id => document.getElementById(id);
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const num = n => r2(n).toLocaleString('en-PK');
const today = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const uid = () => 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
let toastT = null;
const toast = m => { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); };
const modal = (title, html) => { $('dtitle').textContent = title; $('dbody').onclick = null; $('dbody').innerHTML = html; if (!$('dialog').open) $('dialog').showModal(); };
$('dclose').onclick = () => $('dialog').close();

// ---------- state ----------
let user = null, role = '', view = 'sale';
let items = [], cats = [], sales = [], cfg = { staffPin: '', shopName: 'Mohsin Garments', tagline: 'Premium Menswear & Fabrics', address: '', phone: '', phone2: '', notes: '', footer: 'Shukriya — dobara tashreef layein', showLogo: true, paper: '80', pwidth: '', shift: '' };
let sales30 = [], saleCat = '';
const finePointer = () => matchMedia('(pointer:fine)').matches;
// Direct print: har device ki apni setting (PC par chalu, mobile par band)
const directPrint = () => { const v = localStorage.getItem('mg-direct-print'); return v == null ? finePointer() : v === '1'; };
let cart = [], paid = null, discAll = 0, custName = '';
const stops = [];
const isOwner = () => role === 'owner';

// ---------- auth ----------
$('login').querySelectorAll('[data-role]').forEach(b => b.onclick = () => {
  $('login').querySelectorAll('[data-role]').forEach(x => x.classList.toggle('selected', x === b));
  $('ownerForm').hidden = b.dataset.role !== 'owner'; $('staffForm').hidden = b.dataset.role !== 'staff';
});
$('ownerForm').onsubmit = async e => {
  e.preventDefault(); $('loginMsg').textContent = '';
  const f = e.target;
  try { await signInWithEmailAndPassword(auth, f.elements.email.value.trim(), f.elements.password.value); }
  catch (err) { $('loginMsg').textContent = 'Login nahi hua: ' + (err.code || err.message); }
};
// Mulazim: PIN ka hash = key id. Rules: session doc tabhi banta hai jab keys/<hash> active ho.
async function pinKey(pin) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mg-v1:' + pin));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
let pendingKey = '';
$('staffForm').onsubmit = async e => {
  e.preventDefault(); $('loginMsg').textContent = '';
  const pin = e.target.elements.pin.value.trim();
  if (!/^\d{4,6}$/.test(pin)) { $('loginMsg').textContent = 'PIN 4-6 hindse ka hai'; return; }
  try {
    pendingKey = await pinKey(pin);
    await signInAnonymously(auth);
  } catch (err) { $('loginMsg').textContent = err.message || 'Nahi hua'; }
};
$('logout').onclick = async () => { if (confirm('Logout karein?')) { localStorage.removeItem('mg-staff-pin'); await signOut(auth); } };

onAuthStateChanged(auth, async u => {
  stops.splice(0).forEach(s => s());
  user = u;
  if (!u) { role = ''; $('app').hidden = true; $('login').hidden = false; return; }
  if (u.isAnonymous) {
    try {
      const sRef = doc(col('sessions'), u.uid);
      const have = await getDoc(sRef).catch(() => null);
      if (!have || !have.exists()) {
        if (!pendingKey) throw Error('Dobara PIN se login karein');
        await setDoc(sRef, { key: pendingKey, createdAt: Date.now() });
      }
      pendingKey = '';
      role = 'staff';
    } catch (err) {
      pendingKey = '';
      $('loginMsg').textContent = /permission/i.test(err.message) ? 'PIN ghalat hai (ya malik ne band kar diya)' : err.message;
      await signOut(auth); return;
    }
  } else if (OWNER_EMAILS.includes((u.email || '').toLowerCase())) role = 'owner';
  else { $('loginMsg').textContent = 'Yeh email malik ki list mein nahi'; await signOut(auth); return; }
  $('login').hidden = true; $('app').hidden = false;
  $('who').textContent = role === 'owner' ? 'Malik · ' + u.email : 'Mulazim';
  document.querySelectorAll('.owner').forEach(b => b.hidden = !isOwner());
  listen();
  route('sale');
});

function listen() {
  stops.push(onSnapshot(col('items'), s => { items = s.docs.map(d => ({ ...d.data(), id: d.id })); render(); }, e => $('status').textContent = 'Items: ' + e.message));
  stops.push(onSnapshot(col('categories'), s => { cats = s.docs.map(d => ({ ...d.data(), id: d.id })).sort((a, b) => a.name.localeCompare(b.name)); render(); }));
  // pichle 30 din ki sales: "zyada bikne wale" ke liye; aaj ki sales isi mein se. Sales hisaab bhi in dinon ke liye isi ko live use karta hai.
  salesWinFrom = daysAgo(30);
  stops.push(onSnapshot(query(col('sales'), where('date', '>=', salesWinFrom)), s => {
    sales30 = s.docs.map(d => ({ ...d.data(), id: d.id }));
    sales = sales30.filter(x => x.date === today()).sort((a, b) => b.at - a.at);
    if (view === 'history') render(); else if (view === 'sale') paintTop();
  }));
  stops.push(onSnapshot(doc(col('config'), 'shop'), d => { if (d.exists()) cfg = { ...cfg, ...d.data() }; paintBrand(); $('status').textContent = ''; }));
}

// ---------- routing ----------
document.querySelector('.nav').onclick = e => { const b = e.target.closest('[data-view]'); if (b) route(b.dataset.view); };
function route(v) {
  if (!isOwner() && ['items', 'cats', 'settings'].includes(v)) v = 'sale';
  view = v;
  hideTip();
  $('main').classList.toggle('wide', v === 'sale' || (v === 'history' && isOwner()));
  document.querySelectorAll('.nav [data-view]').forEach(b => b.classList.toggle('selected', b.dataset.view === v));
  $('title').textContent = { sale: 'Sale', history: isOwner() ? 'Sales hisaab' : 'Aaj ki Sales', items: 'Items', cats: 'Categories', settings: 'Settings' }[v];
  render();
}
function render() {
  const m = $('main');
  if (view === 'sale') renderSale(m);
  else if (view === 'history') { if (isOwner()) renderReport(m); else renderHistory(m); }
  else if (view === 'items') renderItems(m);
  else if (view === 'cats') renderCats(m);
  else if (view === 'settings') renderSettings(m);
}

// ---------- variants ----------
const vkey = (size, color) => `${size || '-'}|${color || '-'}`;
const vLabel = v => [v.size, v.color].filter(x => x && x !== '-').join(' · ');
function allVariants() {
  const out = [];
  for (const it of items) {
    if (it.active === false) continue;
    const vs = Array.isArray(it.variants) && it.variants.length ? it.variants : [{ key: '-|-', size: '', color: '', stock: Number(it.stock) || 0, barcode: it.barcode || '' }];
    for (const v of vs) out.push({ item: it, v, name: it.name, code: it.code || '', label: vLabel(v), rate: Number(v.rate ?? it.rate) || 0, stock: Number(v.stock) || 0, barcode: v.barcode || '' });
  }
  return out;
}
function findHits(q) {
  q = norm(q); if (!q) return [];
  const all = allVariants();
  const exact = all.filter(x => x.barcode && norm(x.barcode) === q);
  if (exact.length) return exact;
  const words = q.split(' ');
  return all.filter(x => { const hay = norm(`${x.name} ${x.code} ${x.label} ${x.item.category || ''}`); return words.every(w => hay.includes(w)); }).slice(0, 40);
}

// ---------- SALE ----------
const lineTotal = l => r2(l.qty * l.rate - (Number(l.disc) || 0));
const cartTotal = () => r2(cart.reduce((n, l) => n + lineTotal(l), 0) - (Number(discAll) || 0));
function renderSale(m) {
  const total = cartTotal(), pay = paid == null ? total : paid, change = r2(pay - total);
  m.innerHTML = `<div class="saleWrap">
  <aside class="side sLeft"><div class="sideH">⭐ Zyada bikne wale</div><div id="topSell" class="topSell"></div></aside>
  <section class="sCenter">
  <div class="box search">
    <input id="q" placeholder="Item ka naam / code / barcode likhein (scanner bhi chalega)" autocomplete="off">
    <div id="hits" class="results" hidden></div>
  </div>
  <div id="cart">${cart.length ? cart.map((l, i) => `<div class="line">
      <div class="nm"><b>${esc(l.name)}</b><small>${[l.label, l.code].filter(Boolean).map(esc).join(' · ')}${l.label || l.code ? ' · ' : ''}stock ${num(l.stock)}</small></div>
      <button class="danger x" data-del="${i}">✕</button>
      <div class="inputs">
        <label>Qty<input type="number" min="0" step="1" inputmode="numeric" data-qty="${i}" value="${l.qty}"></label>
        <label>Rate<input type="number" min="0" step="any" inputmode="decimal" data-rate="${i}" value="${l.rate}"${isOwner() ? '' : ' readonly'}></label>
        <label>Disc Rs<input type="number" min="0" step="any" inputmode="decimal" data-disc="${i}" value="${l.disc || ''}"></label>
        <div class="amt"><small id="qr${i}">${num(l.qty)} × ${num(l.rate)}</small><br><b id="amt${i}">${num(lineTotal(l))}</b></div>
      </div></div>`).join('') : '<div class="empty">Item search / scan karein, ya chips aur items par tap karein</div>'}</div>
  ${cart.length ? `<div class="box totals">
    <label>Customer naam (ikhtiyari)<input id="cust" value="${esc(custName)}"></label>
    <label>Bill discount Rs<input id="discAll" type="number" min="0" step="any" inputmode="decimal" value="${discAll || ''}"></label>
    <div class="big"><span>${cart.reduce((n, l) => n + l.qty, 0)} pcs · ${cart.length} items</span><strong id="tot">Rs ${num(total)}</strong></div>
    <label>Paid (cash mila)<input id="paid" type="number" min="0" step="any" inputmode="decimal" value="${pay}"></label>
    <label>Change (wapas)<input id="chg" readonly value="${num(change)}"></label>
  </div>
  <div class="actions"><button class="danger" id="clear">✕ Naya bill</button><button class="green" id="save">💾 Save + Print · Rs ${num(total)}</button></div>` : ''}
  </section>
  <aside class="side sRight"><div class="sideH">👕 Saare items</div><div id="catTabs" class="catTabs"></div><div id="allItems" class="igrid"></div></aside>
  </div>`;
  paintTop(); paintAll();
  const q = $('q');
  if (finePointer()) q.focus();
  q.oninput = () => showHits(q.value);
  q.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); const h = findHits(q.value); if (h.length === 1 || (h.length && h[0].barcode && norm(h[0].barcode) === norm(q.value))) { addLine(h[0]); q.value = ''; $('hits').hidden = true; } else if (!h.length) toast('Item nahi mila'); }
    if (e.key === 'Escape') { $('hits').hidden = true; }
  };
  m.oninput = e => {
    const t = e.target, i = t.dataset.qty ?? t.dataset.rate ?? t.dataset.disc;
    if (i != null) {
      const l = cart[i];
      if (t.dataset.qty != null) l.qty = Math.max(0, Number(t.value) || 0);
      if (t.dataset.rate != null) l.rate = Math.max(0, Number(t.value) || 0);
      if (t.dataset.disc != null) l.disc = Math.max(0, Number(t.value) || 0);
      $('amt' + i).textContent = num(lineTotal(l)); $('qr' + i).textContent = `${num(l.qty)} × ${num(l.rate)}`; refreshTotals();
    } else if (t.id === 'discAll') { discAll = Math.max(0, Number(t.value) || 0); refreshTotals(); }
    else if (t.id === 'paid') { paid = t.value === '' ? null : Math.max(0, Number(t.value) || 0); refreshTotals(); }
    else if (t.id === 'cust') custName = t.value;
  };
  m.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.del != null) { cart.splice(Number(b.dataset.del), 1); if (!cart.length) { paid = null; discAll = 0; } render(); }
    else if (b.id === 'clear') { if (confirm('Bill saaf karein?')) { cart = []; paid = null; discAll = 0; custName = ''; render(); } }
    else if (b.id === 'save') saveSale(b);
    else if (b.dataset.pick) pickItem(b.dataset.pick);
    else if (b.dataset.cat != null) { saleCat = b.dataset.cat; paintAll(); }
    else if (b.dataset.hit != null) { const h = findHits(q.value)[Number(b.dataset.hit)]; if (h) { addLine(h); q.value = ''; $('hits').hidden = true; } }
  };
}
// ---- side panels: zyada bikne wale + saare items ----
const itemStock = it => Array.isArray(it.variants) && it.variants.length ? it.variants.reduce((n, v) => n + (Number(v.stock) || 0), 0) : Number(it.stock) || 0;
function topSellers(n = 12) {
  const cnt = new Map();
  for (const s of sales30) for (const l of s.lines || []) cnt.set(l.itemId, (cnt.get(l.itemId) || 0) + (Number(l.qty) || 0));
  return [...cnt].map(([id, q]) => ({ it: items.find(i => i.id === id && i.active !== false), q })).filter(x => x.it).sort((a, b) => b.q - a.q).slice(0, n);
}
function paintTop() {
  const box = $('topSell'); if (!box) return;
  const t = topSellers();
  box.innerHTML = t.length ? t.map(x => `<button class="bigChip" data-pick="${x.it.id}"><b>${esc(x.it.name)}</b><small>Rs ${num(x.it.rate)} · ${num(x.q)} bike</small></button>`).join('')
    : '<div class="muted sideEmpty">Sales hone ke baad yahan zyada bikne wale items aayenge</div>';
}
function paintAll() {
  const tabs = $('catTabs'), box = $('allItems'); if (!tabs || !box) return;
  const used = [...new Set(items.filter(i => i.active !== false && i.category).map(i => i.category))];
  const names = cats.map(c => c.name).filter(n => used.includes(n));
  if (saleCat && !names.includes(saleCat)) saleCat = '';
  tabs.innerHTML = ['', ...names].map(n => `<button data-cat="${esc(n)}" class="${n === saleCat ? 'selected' : ''}">${n ? esc(n) : 'Sab'}</button>`).join('');
  const list = items.filter(i => i.active !== false && (!saleCat || i.category === saleCat)).sort((a, b) => a.name.localeCompare(b.name));
  box.innerHTML = list.length ? list.map(it => { const st = itemStock(it), nv = (it.variants || []).length;
    return `<button class="icard${st <= 0 ? ' zero' : ''}" data-pick="${it.id}"><b>${esc(it.name)}</b><span>Rs ${num(it.rate)}</span><small>stock ${num(st)}${nv > 1 ? ' · ' + nv + ' size/color' : ''}</small></button>`; }).join('')
    : '<div class="muted sideEmpty">Koi item nahi</div>';
}
// item tap: ek hi variant ho to seedha bill mein, warna size/color chunein
function pickItem(id) {
  const it = items.find(i => i.id === id); if (!it) return;
  const vs = allVariants().filter(x => x.item.id === id);
  if (!vs.length) return;
  if (vs.length === 1) { addLine(vs[0]); return; }
  modal(it.name + ' — size / color', `<div class="vpick">${vs.map((x, i) => `<button class="vbtn${x.stock <= 0 ? ' zero' : ''}" data-vp="${i}"><b>${esc(x.label || '-')}</b><small>Rs ${num(x.rate)} · stock ${num(x.stock)}</small></button>`).join('')}</div>`);
  $('dbody').onclick = e => { const b = e.target.closest('[data-vp]'); if (!b) return; $('dialog').close(); addLine(vs[Number(b.dataset.vp)]); };
}
function refreshTotals() {
  const total = cartTotal(), pay = paid == null ? total : paid;
  if ($('tot')) $('tot').textContent = 'Rs ' + num(total);
  if ($('paid') && paid == null) $('paid').value = total;
  if ($('chg')) $('chg').value = num(pay - total);
  if ($('save')) $('save').textContent = '💾 Save + Print · Rs ' + num(total);
}
function showHits(v) {
  const box = $('hits'); const h = findHits(v);
  if (!v.trim()) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = h.length ? h.map((x, i) => `<button class="hit${x.stock <= 0 ? ' zero' : ''}" data-hit="${i}">
    <span><b>${esc(x.name)}</b><small>${esc(x.label || '')}${x.code ? ' · ' + esc(x.code) : ''}${x.item.category ? ' · ' + esc(x.item.category) : ''}</small></span>
    <span class="rate"><b>Rs ${num(x.rate)}</b><br><small>stock ${num(x.stock)}</small></span></button>`).join('') : '<div class="empty">Koi item nahi mila</div>';
}
function addLine(h) {
  const old = cart.find(l => l.itemId === h.item.id && l.key === h.v.key);
  if (old) old.qty += 1;
  else cart.push({ itemId: h.item.id, key: h.v.key || '-|-', name: h.name, code: h.code, label: h.label, size: h.v.size || '', color: h.v.color || '', qty: 1, rate: h.rate, disc: 0, stock: h.stock });
  paid = null;
  render();
  toast('✓ ' + h.name + (h.label ? ' · ' + h.label : ''));
}
// USB / Bluetooth scanner: tez typing + Enter
let scanBuf = '', scanAt = 0;
document.addEventListener('keydown', e => {
  if (view !== 'sale' || $('dialog').open || e.ctrlKey || e.altKey || e.metaKey) return;
  const inField = e.target.matches?.('input,textarea,select');
  const now = Date.now();
  if (e.key === 'Enter') {
    if (scanBuf.length >= 4 && now - scanAt < 120 && !inField) { const h = findHits(scanBuf); if (h.length) addLine(h[0]); else toast(`"${scanBuf}" nahi mila`); e.preventDefault(); }
    scanBuf = ''; return;
  }
  if (e.key.length === 1) { if (now - scanAt > 120) scanBuf = ''; scanBuf += e.key; scanAt = now; }
});

async function saveSale(btn) {
  const lines = cart.filter(l => l.qty > 0);
  if (!lines.length) { toast('Qty likhein'); return; }
  const total = cartTotal(), pay = paid == null ? total : paid;
  if (pay < total && !confirm(`Paid (${num(pay)}) bill (${num(total)}) se kam hai. Phir bhi save karein?`)) return;
  btn.disabled = true;
  try {
    const no = await runTransaction(db, async tx => {
      const cRef = doc(col('config'), 'counter');
      const c = await tx.get(cRef);
      const next = (c.exists() ? Number(c.data().sale) || 0 : 0) + 1;
      // stock kam karo (har item doc ek dafa)
      const byItem = new Map();
      lines.forEach(l => { if (!byItem.has(l.itemId)) byItem.set(l.itemId, []); byItem.get(l.itemId).push(l); });
      const updates = [];
      for (const [itemId, ls] of byItem) {
        const ref = doc(col('items'), itemId);
        const snap = await tx.get(ref);
        if (!snap.exists()) continue;
        const it = snap.data();
        if (Array.isArray(it.variants) && it.variants.length) {
          const vs = it.variants.map(v => ({ ...v }));
          for (const l of ls) { const v = vs.find(x => x.key === l.key); if (v) v.stock = r2((Number(v.stock) || 0) - l.qty); }
          updates.push([ref, { variants: vs, updatedAt: Date.now() }]);
        } else {
          updates.push([ref, { stock: r2((Number(it.stock) || 0) - ls.reduce((n, l) => n + l.qty, 0)), updatedAt: Date.now() }]);
        }
      }
      updates.forEach(([ref, d]) => tx.set(ref, d, { merge: true }));
      tx.set(cRef, { sale: next }, { merge: true });
      const id = uid();
      tx.set(doc(col('sales'), id), {
        id, no: next, date: today(), at: Date.now(), customer: custName.trim(),
        lines: lines.map(l => ({ itemId: l.itemId, key: l.key, name: l.name, code: l.code, size: l.size, color: l.color, qty: l.qty, rate: l.rate, disc: Number(l.disc) || 0 })),
        sub: r2(lines.reduce((n, l) => n + lineTotal(l), 0)), disc: Number(discAll) || 0, total, paid: pay, change: r2(pay - total),
        by: user.uid, role
      });
      return next;
    });
    const saved = { no, date: today(), at: Date.now(), customer: custName.trim(), lines, disc: discAll, total, paid: pay, change: r2(pay - total) };
    cart = []; paid = null; discAll = 0; custName = '';
    render();
    if (!directPrint()) toast(`Sale #${saved.no} save ho gayi`);
    printReceipt(saved, true);
  } catch (e) { toast('Save nahi hui: ' + (e.message || e)); }
  finally { btn.disabled = false; }
}

// ---------- logo ----------
// bw=true: rasid (thermal printer sirf kala chhapta hai). size px.
function logoMark(size = 40, bw = false) {
  const gold = bw ? '#000' : '#d9b65c', bg = bw ? '#fff' : '#0f2a55', txt = bw ? '#000' : '#f4dc9a', sub = bw ? '#000' : '#f6e7c9';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}" style="display:block;flex:none">
  <rect width="512" height="512" rx="104" fill="${bg}"${bw ? ' stroke="#000" stroke-width="18"' : ''}/>
  <rect x="30" y="30" width="452" height="452" rx="84" fill="none" stroke="${gold}" stroke-width="${bw ? 16 : 6}"/>
  <text x="256" y="300" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-size="232" font-weight="700" fill="${txt}" letter-spacing="-10">MG</text>
  <line x1="120" y1="352" x2="216" y2="352" stroke="${gold}" stroke-width="${bw ? 8 : 3}"/><line x1="296" y1="352" x2="392" y2="352" stroke="${gold}" stroke-width="${bw ? 8 : 3}"/><path d="M256 344l8 8-8 8-8-8z" fill="${gold}"/>
  <text x="256" y="404" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-size="${bw ? 30 : 27}"${bw ? ' font-weight="700"' : ''} fill="${sub}" letter-spacing="6">MOHSIN GARMENTS</text></svg>`;
}
function brandLockup(size = 36) {
  return `<span class="brand">${logoMark(size)}<span class="brand-t"><b>${esc(cfg.shopName || 'Mohsin Garments')}</b><small>${esc(cfg.tagline || '')}</small></span></span>`;
}
function paintBrand() { const h = $('brandHead'); if (h) h.innerHTML = brandLockup(34); const l = $('brandLogin'); if (l) l.innerHTML = logoMark(96); }

// ---------- receipt ----------
// Share / WhatsApp ke liye sada text
function receiptText(s) {
  const W = 32, line = (l, r) => { l = String(l); r = String(r); return (l + ' '.repeat(Math.max(1, W - l.length - r.length))).slice(0, W - r.length) + r; };
  const center = t => { t = String(t).slice(0, W); return ' '.repeat(Math.floor((W - t.length) / 2)) + t; };
  const hr = '-'.repeat(W);
  const out = [center(cfg.shopName || 'Mohsin Garments')];
  if (cfg.address) out.push(center(cfg.address));
  if (cfg.phone || cfg.phone2) out.push(center([cfg.phone, cfg.phone2].filter(Boolean).join(' | ')));
  out.push(hr, line('Bill #' + (s.no || ''), new Date(s.at || Date.now()).toLocaleString('en-GB', { hour12: true })));
  if (s.customer) out.push('Customer: ' + s.customer);
  out.push(hr);
  for (const l of s.lines) {
    out.push((l.name + (l.size || l.color ? ' ' + [l.size, l.color].filter(Boolean).join('/') : '')).slice(0, W));
    out.push(line(`  ${num(l.qty)} x ${num(l.rate)}${l.disc ? ' -' + num(l.disc) : ''}`, num(l.qty * l.rate - (l.disc || 0))));
  }
  out.push(hr);
  if (s.disc) out.push(line('Discount:', '-' + num(s.disc)));
  out.push(line('TOTAL:', 'Rs ' + num(s.total)), line('Paid:', num(s.paid)), line('Change:', num(s.change)), hr);
  if (cfg.notes) out.push(...String(cfg.notes).split('\n').map(x => x.trim()).filter(Boolean));
  out.push(center(cfg.footer || ''), '', '');
  return out.join('\n');
}
// Printer ke liye HTML rasid (logo + table)
function receiptHtml(s) {
  const pcs = s.lines.reduce((a, l) => a + (Number(l.qty) || 0), 0);
  const sub = s.lines.reduce((a, l) => a + l.qty * l.rate - (l.disc || 0), 0);
  const dt = new Date(s.at || Date.now());
  return `<div class="rc">
    ${cfg.showLogo !== false ? `<div class="rc-logo">${logoMark(150, true)}</div>` : ''}
    <div class="rc-name">${esc(cfg.shopName || 'Mohsin Garments')}</div>
    ${cfg.tagline ? `<div class="rc-tag">${esc(cfg.tagline)}</div>` : ''}
    ${cfg.address ? `<div class="rc-c">${esc(cfg.address)}</div>` : ''}
    ${cfg.phone || cfg.phone2 ? `<div class="rc-c">${esc([cfg.phone, cfg.phone2].filter(Boolean).join('  |  '))}</div>` : ''}
    <div class="rc-hr"></div>
    <div class="rc-meta"><span><b>Bill #${esc(s.no)}</b></span><span>${dt.toLocaleDateString('en-GB')} ${dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true })}</span></div>
    ${s.customer ? `<div class="rc-meta"><span>Customer: <b>${esc(s.customer)}</b></span></div>` : ''}
    <table class="rc-t"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
    ${s.lines.map(l => `<tr><td>${esc(l.name)}${l.size || l.color ? `<br><small>${esc([l.size, l.color].filter(Boolean).join(' / '))}</small>` : ''}${l.disc ? `<br><small>Disc -${num(l.disc)}</small>` : ''}</td><td class="n">${num(l.qty)}</td><td class="n">${num(l.rate)}</td><td class="n">${num(l.qty * l.rate - (l.disc || 0))}</td></tr>`).join('')}
    </tbody></table>
    <div class="rc-hr"></div>
    <div class="rc-row"><span>Pieces: ${num(pcs)}</span><span>Subtotal: ${num(sub)}</span></div>
    ${s.disc ? `<div class="rc-row"><span>Discount</span><span>-${num(s.disc)}</span></div>` : ''}
    <div class="rc-row rc-total"><span>TOTAL</span><span>Rs ${num(s.total)}</span></div>
    <div class="rc-row"><span>Paid</span><span>${num(s.paid)}</span></div>
    <div class="rc-row"><span>Change</span><span>${num(s.change)}</span></div>
    <div class="rc-hr"></div>
    ${cfg.notes ? `<div class="rc-notes">${esc(cfg.notes).replace(/\n/g, '<br>')}</div>` : ''}
    ${cfg.footer ? `<div class="rc-foot">${esc(cfg.footer)}</div>` : ''}
    <div class="rc-tiny">Mohsin Garments POS</div>
  </div>`;
}
// Epson TM-T88V (80mm roll): asal chhapne ki jagah 72mm, dono taraf ~4mm khaali. Isliye content 4mm right khiska kar 72mm chaura.
function printGeom() {
  const p = cfg.paper === '58' ? 58 : 80;
  const pw = Number(cfg.pwidth) > 0 ? Number(cfg.pwidth) : (p === 58 ? 48 : 72);
  const sh = cfg.shift !== '' && cfg.shift != null && !isNaN(Number(cfg.shift)) ? Number(cfg.shift) : (p - pw) / 2;
  return { p, pw, sh };
}
function doPrint(s) {
  const { p, pw, sh } = printGeom();
  let st = $('paperCss'); if (!st) { st = document.createElement('style'); st.id = 'paperCss'; document.head.appendChild(st); }
  st.textContent = `@media print{@page{size:${p}mm auto;margin:0}#printArea{width:${pw}mm;margin-left:${sh}mm}}`;
  $('printArea').innerHTML = receiptHtml(s);
  window.print();
}
// Direct print chalu: popup nahi, seedha printer (Chrome --kiosk-printing ho to preview bhi nahi aata)
// auto=true: sale save hote hi
function printReceipt(s, auto = false) {
  if (directPrint()) { doPrint(s); toast(`🖨 Bill #${s.no} print ho gaya`); return; }
  modal('Bill #' + s.no, `<div class="rc-preview">${receiptHtml(s)}</div>
    <div class="row"><button class="primary" id="pPrint">🖨 Print</button><button id="pShare">📤 Share / PDF</button></div>`);
  $('pPrint').onclick = () => doPrint(s);
  $('pShare').onclick = () => shareReceipt(s);
  if (auto) setTimeout(() => doPrint(s), 150);
}

async function shareReceipt(s) {
  const text = receiptText(s);
  if (navigator.share) { try { await navigator.share({ title: 'Bill #' + s.no, text }); } catch {} }
  else { try { await navigator.clipboard.writeText(text); toast('Bill copy ho gaya — WhatsApp mein paste karein'); } catch { doPrint(s); } }
}

// ---------- HISTORY ----------
function renderHistory(m) {
  const tot = sales.reduce((n, s) => n + (Number(s.total) || 0), 0), pcs = sales.reduce((n, s) => n + s.lines.reduce((a, l) => a + l.qty, 0), 0);
  m.innerHTML = `<div class="stat"><div><small>Aaj ke bill</small><strong>${sales.length}</strong></div><div><small>Pieces</small><strong>${num(pcs)}</strong></div><div><small>Kul sale</small><strong>Rs ${num(tot)}</strong></div></div>
  <div class="box list">${sales.length ? sales.map(s => `<div class="it"><span><b>#${s.no}</b> · ${new Date(s.at).toLocaleTimeString('en-PK')}${s.customer ? ' · ' + esc(s.customer) : ''}<small>${s.lines.map(l => `${esc(l.name)}${l.size || l.color ? ' ' + esc([l.size, l.color].filter(Boolean).join('/')) : ''} ×${num(l.qty)}`).join(', ')}</small></span>
    <span style="text-align:right"><b>Rs ${num(s.total)}</b><br><button class="x" data-rp="${s.id}">🖨</button> <button class="x" data-sh="${s.id}" title="Share">📤</button>${isOwner() ? ` <button class="x danger" data-void="${s.id}">Wapas</button>` : ''}</span></div>`).join('') : '<div class="empty">Aaj koi sale nahi</div>'}</div>`;
  m.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.rp) { const s = sales.find(x => x.id === b.dataset.rp); if (s) printReceipt(s); }
    if (b.dataset.sh) { const s = sales.find(x => x.id === b.dataset.sh); if (s) shareReceipt(s); }
    if (b.dataset.void) voidSale(b.dataset.void);
  };
}
async function voidSale(id) {
  const s = sales.find(x => x.id === id); if (!s) return;
  if (!confirm(`Bill #${s.no} (Rs ${num(s.total)}) wapas karein? Stock wapas jud jayega aur bill delete ho jayega.`)) return;
  try {
    await runTransaction(db, async tx => {
      const byItem = new Map();
      s.lines.forEach(l => { if (!byItem.has(l.itemId)) byItem.set(l.itemId, []); byItem.get(l.itemId).push(l); });
      const ups = [];
      for (const [itemId, ls] of byItem) {
        const ref = doc(col('items'), itemId); const snap = await tx.get(ref); if (!snap.exists()) continue; const it = snap.data();
        if (Array.isArray(it.variants) && it.variants.length) { const vs = it.variants.map(v => ({ ...v })); for (const l of ls) { const v = vs.find(x => x.key === l.key); if (v) v.stock = r2((Number(v.stock) || 0) + l.qty); } ups.push([ref, { variants: vs }]); }
        else ups.push([ref, { stock: r2((Number(it.stock) || 0) + ls.reduce((n, l) => n + l.qty, 0)) }]);
      }
      ups.forEach(([ref, d]) => tx.set(ref, d, { merge: true }));
      tx.delete(doc(col('sales'), id));
    });
    toast('Bill wapas ho gaya');
  } catch (e) { toast('Nahi hua: ' + e.message); }
}

// ---------- SALES HISAAB (sirf malik) — v1.4.0 ----------
// Calendar se "kahan se → kahan tak", din-wise / ghanta-wise / mahina-wise chart, zyada bikne wale items, din-wise bills.
// Pichle 30 din: live sales30 se. Us se purane din: Firestore se EK dafa (getDocsFromServer) la kar din-wise jor
// localStorage (dayAgg) mein — har dafa poori sale dobara nahi parhni padti (Firestore reads bachte hain), offline bhi nazar aata hai.
const APP_START = '2026-09-01';                  // is se pehle koi sale nahi — in dinon ke liye Firestore se kuch nahi mangwate
const WD = ['Itwar', 'Peer', 'Mangal', 'Budh', 'Jumeraat', 'Juma', 'Hafta'];
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ds2d = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const d2ds = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const addDays = (s, n) => { const d = ds2d(s); d.setDate(d.getDate() + n); return d2ds(d); };
const listDays = (a, b) => { const out = []; for (let s = a; s <= b && out.length < 2000; s = addDays(s, 1)) out.push(s); return out; };
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return d2ds(new Date(y, m, 0, 12)); };        // ym = 'YYYY-MM'
const monthAdd = (ym, n) => { const [y, m] = ym.split('-').map(Number); return d2ds(new Date(y, m - 1 + n, 1, 12)).slice(0, 7); };
const dayName = (s, yr) => { const d = ds2d(s); return `${WD[d.getDay()]}, ${d.getDate()} ${MN[d.getMonth()]}${yr ? ' ' + d.getFullYear() : ''}`; };
const dateName = s => { const d = ds2d(s); return `${d.getDate()} ${MN[d.getMonth()]} ${d.getFullYear()}`; };
const monName = ym => `${MN[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const r1 = x => String(Math.round(x * 10) / 10);
const compact = n => { n = Number(n) || 0; const a = Math.abs(n); return a >= 1e7 ? r1(n / 1e7) + 'Cr' : a >= 1e5 ? r1(n / 1e5) + 'L' : a >= 1e3 ? r1(n / 1e3) + 'K' : String(Math.round(n)); };
const niceMax = v => { if (!(v > 0)) return 0; const e = 10 ** Math.floor(Math.log10(v)); for (const f of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (f * e >= v - 1e-9) return f * e; return 10 * e; };

let salesWinFrom = daysAgo(30);                  // sales30 listener isi tareekh se shuru (listen() set karta hai)
const AGG_KEY = 'mg-dayagg-v1:' + SHOP_ID;
let dayAgg = {};                                 // { 'YYYY-MM-DD': [kul Rs, bills, pcs, { itemId: [naam, pcs, Rs] }] }
try { dayAgg = JSON.parse(localStorage.getItem(AGG_KEY) || '{}') || {}; } catch { dayAgg = {}; }
function saveAgg() {                             // device par sirf pichle ~15 mahine rakhein (memory mein sab rehta hai)
  const keep = monthAdd(today().slice(0, 7), -15) + '-01', o = {};
  for (const k in dayAgg) if (k >= keep) o[k] = dayAgg[k];
  try { localStorage.setItem(AGG_KEY, JSON.stringify(o)); } catch {}
}
const ZERO = [0, 0, 0, {}];
let liveAgg = {}, aggBusy = false, aggErr = '', aggProg = '', repHold = false;
const dayBills = new Map();                      // purane din ke bills: array | 'wait' | 'err'
const PRESETS = [['aaj', 'Aaj'], ['kal', 'Kal'], ['d7', '7 din'], ['d30', '30 din'], ['mah', 'Is mahina'], ['pmah', 'Pichla mahina']];
let rep = { pre: 'aaj', from: today(), to: today(), sort: 'q', open: new Set([today()]), mTable: false };

function presetRange(p) {
  const t = today(), ym = t.slice(0, 7);
  if (p === 'kal') return [daysAgo(1), daysAgo(1)];
  if (p === 'd7') return [daysAgo(6), t];
  if (p === 'd30') return [daysAgo(29), t];
  if (p === 'mah') return [ym + '-01', t];
  if (p === 'pmah') { const pm = monthAdd(ym, -1); return [pm + '-01', monthEnd(pm)]; }
  return [t, t];
}
// sales docs → din-wise jor
function aggOf(list) {
  const out = {};
  for (const s of list) {
    if (!s || !s.date) continue;
    const a = out[s.date] || (out[s.date] = [0, 0, 0, {}]);
    a[0] = r2(a[0] + (Number(s.total) || 0)); a[1]++;
    for (const l of s.lines || []) {
      const q = Number(l.qty) || 0, k = l.itemId || ('n:' + (l.name || ''));
      a[2] = r2(a[2] + q);
      const t = a[3][k] || (a[3][k] = [l.name || '', 0, 0]);
      t[1] = r2(t[1] + q); t[2] = r2(t[2] + q * (Number(l.rate) || 0) - (Number(l.disc) || 0));
    }
  }
  return out;
}
// ek din ka hisaab; null = abhi load nahi hua
function dayStat(d) {
  if (d < APP_START || d > today()) return ZERO;
  if (d >= salesWinFrom) return liveAgg[d] || ZERO;
  return dayAgg[d] || null;
}
function sumDays(days) {
  const r = { t: 0, b: 0, p: 0, items: new Map(), miss: 0 };
  for (const d of days) {
    const a = dayStat(d); if (!a) { r.miss++; continue; }
    r.t += a[0]; r.b += a[1]; r.p += a[2];
    for (const k in a[3]) { const [n, q, amt] = a[3][k]; const x = r.items.get(k) || { n, q: 0, amt: 0 }; x.q += q; x.amt += amt; if (!x.n) x.n = n; r.items.set(k, x); }
  }
  r.t = r2(r.t); r.p = r2(r.p);
  return r;
}
// 30 din se purane jo din abhi device par nahi — mahina-wise tukde [pehla, aakhri]
function oldChunks(from, to) {
  const end = to < salesWinFrom ? to : addDays(salesWinFrom, -1), start = from < APP_START ? APP_START : from, out = [];
  if (start > end) return out;
  for (let ym = start.slice(0, 7); ym <= end.slice(0, 7); ym = monthAdd(ym, 1)) {
    const a = ym + '-01' < start ? start : ym + '-01', b = monthEnd(ym) > end ? end : monthEnd(ym);
    const miss = listDays(a, b).filter(d => !dayAgg[d]);
    if (miss.length) out.push([miss[0], miss[miss.length - 1]]);
  }
  return out;
}
async function loadOld(chunks) {
  if (aggBusy) return;
  aggBusy = true; aggErr = '';
  try {
    for (let i = 0; i < chunks.length; i++) {
      const [a, b] = chunks[i];
      aggProg = `${i + 1}/${chunks.length}`;
      const note = $('repNote'); if (note) note.textContent = `⏳ Purana hisaab internet se aa raha hai… (${aggProg})`;
      const snap = await getDocsFromServer(query(col('sales'), where('date', '>=', a), where('date', '<=', b)));
      const ag = aggOf(snap.docs.map(d => d.data()));
      for (const d of listDays(a, b)) dayAgg[d] = ag[d] || ZERO;
      saveAgg();
    }
  } catch (e) { aggErr = navigator.onLine ? (e.code || e.message || 'error') : 'offline'; }
  aggBusy = false; aggProg = '';
  if (view === 'history' && isOwner()) render();
}
window.addEventListener('online', () => { aggErr = ''; for (const [d, v] of dayBills) if (v === 'err') dayBills.delete(d); if (view === 'history' && isOwner()) render(); });
// ek din ke bills: pichle 30 din → sales30, purane → Firestore se (din kholne par)
function billsOf(d) {
  if (d < APP_START || d > today()) return [];
  if (d >= salesWinFrom) return sales30.filter(s => s.date === d).sort((a, b) => b.at - a.at);
  return dayBills.get(d);
}
async function loadDayBills(d) {
  if (dayBills.has(d)) return;
  dayBills.set(d, 'wait');
  const q = query(col('sales'), where('date', '==', d));
  let docs = null;
  try { docs = (await getDocsFromServer(q)).docs; }
  catch { try { const c = await getDocsFromCache(q); if (!c.empty) docs = c.docs; } catch {} }
  dayBills.set(d, docs ? docs.map(x => ({ ...x.data(), id: x.id })).sort((a, b) => b.at - a.at) : 'err');
  if (view === 'history' && isOwner()) render();
}
const findSale = id => sales30.find(s => s.id === id) || [...dayBills.values()].flatMap(v => Array.isArray(v) ? v : []).find(s => s.id === id);

// ---- chart (sirf HTML/CSS, koi library nahi — offline chale) ----
// cols: [{ v, label, tip: 'value|detail', attr, sel, dim, wait }]
function barChart(cols) {
  const max = Math.max(0, ...cols.map(c => c.v)), top = niceMax(max);
  const maxI = max > 0 ? cols.findIndex(c => c.v === max) : -1;
  const grid = [0, 0.5, 1].map(f => `<div class="gl" style="bottom:${f * 100}%"><span>${top ? compact(top * f) : f ? '' : '0'}</span></div>`).join('');
  return `<div class="bchart"><div class="plot">${grid}<div class="cols">${cols.map((c, i) => {
    const h = top ? Math.min(100, c.v / top * 100) : 0, cap = c.v > 0 && (i === maxI || c.sel);
    return `<button type="button" class="col${c.sel ? ' sel' : ''}${c.dim ? ' dim' : ''}${c.wait ? ' wait' : ''}" ${c.attr || ''} data-tip="${esc(c.tip)}" aria-label="${esc(String(c.tip).replace('|', ' — '))}"><span class="bar" style="height:${h}%">${cap ? `<i class="cap">${compact(c.v)}</i>` : ''}</span></button>`;
  }).join('')}</div></div><div class="xax">${cols.map(c => `<span>${esc(c.label || '')}</span>`).join('')}</div></div>`;
}
function hourChart(d) {
  const ttl = '📊 Ghanta-wise sale · ' + (d === today() ? 'Aaj' : dayName(d));
  const list = billsOf(d);
  if (list === undefined) loadDayBills(d);
  if (!Array.isArray(list)) return { title: ttl, html: `<div class="empty">${list === 'err' ? '📴 Internet nahi — is din ke bills internet aane par nazar aayenge' : '⏳ Load ho raha hai…'}</div>` };
  if (!list.length) return { title: ttl, html: '<div class="empty">Is din koi sale nahi</div>' };
  const hrs = new Map();
  for (const s of list) { const h = new Date(s.at).getHours(), x = hrs.get(h) || { t: 0, b: 0 }; x.t += Number(s.total) || 0; x.b++; hrs.set(h, x); }
  const hs = [...hrs.keys()], h0 = Math.min(10, ...hs), h1 = Math.max(21, ...hs);
  const h12 = h => (h % 12) || 12, ap = h => (h % 24) < 12 ? 'am' : 'pm';
  const cols = [];
  for (let h = h0; h <= h1; h++) {
    const x = hrs.get(h) || { t: 0, b: 0 };
    cols.push({ v: r2(x.t), label: (h - h0) % 2 === 0 ? h12(h) + ap(h) : '', tip: `Rs ${num(x.t)}|${h12(h)}${ap(h)} – ${h12(h + 1)}${ap(h + 1)} · ${x.b} bills` });
  }
  return { title: ttl, html: barChart(cols), hint: 'Bar par tap karein — us ghante ki sale nazar aayegi' };
}
function rangeChart(days) {
  if (days.length === 1) return hourChart(days[0]);
  if (days.length > 62) {                        // lambi muddat: mahina-wise
    const ms = [...new Set(days.map(d => d.slice(0, 7)))];
    const cols = ms.map(ym => { const S = sumDays(days.filter(d => d.startsWith(ym))); return { v: S.t, label: MN[Number(ym.slice(5)) - 1], wait: S.miss > 0, tip: `Rs ${num(S.t)}|${monName(ym)} · ${num(S.b)} bills · ${num(S.p)} pcs` }; });
    return { title: '📊 Mahina-wise sale (is muddat mein)', html: barChart(cols), hint: 'Bar par tap karein — us mahine ki sale nazar aayegi' };
  }
  const n = days.length, k = Math.ceil(n / (innerWidth < 600 ? 8 : 16));
  let first = true;
  const cols = days.map((d, i) => {
    const a = dayStat(d), dt = ds2d(d), show = (n - 1 - i) % k === 0;
    const label = show ? (first || dt.getDate() === 1 ? `${dt.getDate()} ${MN[dt.getMonth()]}` : String(dt.getDate())) : '';
    if (show) first = false;
    return { v: a ? a[0] : 0, wait: !a, label, tip: a ? `Rs ${num(a[0])}|${dayName(d)} · ${num(a[1])} bills · ${num(a[2])} pcs` : `…|${dayName(d)} · load ho raha hai` };
  });
  return { title: '📊 Din-wise sale', html: barChart(cols), hint: 'Bar par tap karein — us din ki sale nazar aayegi' };
}
function monthBox() {
  const t = today(), cur = t.slice(0, 7), ms = [];
  for (let i = 11; i >= 0; i--) ms.push(monthAdd(cur, -i));
  const fm = rep.from.slice(0, 7);
  const selM = fm === rep.to.slice(0, 7) && rep.from === fm + '-01' && (rep.to === monthEnd(fm) || (fm === cur && rep.to === t)) ? fm : '';
  const data = ms.map(ym => ({ ym, S: sumDays(listDays(ym + '-01', ym === cur ? t : monthEnd(ym))) }));
  const wait = data.some(x => x.S.miss > 0);
  const body = rep.mTable
    ? `<table class="mtab"><thead><tr><th>Mahina</th><th class="n">Bills</th><th class="n">Pieces</th><th class="n">Sale (Rs)</th></tr></thead><tbody>${data.slice().reverse().map(({ ym, S }) => `<tr${ym === selM ? ' class="selr"' : ''}><td>${monName(ym)}</td><td class="n">${num(S.b)}</td><td class="n">${num(S.p)}</td><td class="n"><b>${num(S.t)}</b></td></tr>`).join('')}</tbody></table>`
    : barChart(data.map(({ ym, S }) => ({ v: S.t, label: MN[Number(ym.slice(5)) - 1], attr: `data-mon="${ym}"`, sel: ym === selM, dim: !!selM && ym !== selM, wait: S.miss > 0, tip: `Rs ${num(S.t)}|${monName(ym)} · ${num(S.b)} bills · ${num(S.p)} pcs${S.miss ? ' · load ho raha hai' : ''}` })));
  return `<section class="box${wait ? ' waiting' : ''}" id="mCard"><div class="chH"><b>📅 Mahina-wise sale · 12 mahine</b><button type="button" class="x" id="mTab">${rep.mTable ? '📊 Chart' : '📋 Table'}</button></div>${body}
    <p class="hint">${rep.mTable ? '' : 'Mahine par tap karein — us mahine ka poora hisaab upar aa jayega. '}<button type="button" class="link" id="aggFresh">↻ Purana hisaab taaza karein</button></p></section>`;
}
function topBox(S) {
  const arr = [...S.items].map(([k, x]) => ({ n: items.find(i => i.id === k)?.name || x.n || '—', q: r2(x.q), amt: r2(x.amt) })).filter(x => x.q > 0 || x.amt > 0);
  const byQ = rep.sort === 'q';
  arr.sort((a, b) => byQ ? (b.q - a.q || b.amt - a.amt) : (b.amt - a.amt || b.q - a.q));
  const top = arr.slice(0, 10), mx = Math.max(1e-9, ...top.map(x => byQ ? x.q : x.amt));
  const body = top.length ? `<div class="tops">${top.map((x, i) => `<div class="trow"><span class="tr">${i + 1}</span><span class="tn">${esc(x.n)}</span>
      <span class="tv">${byQ ? `<b>${num(x.q)} pcs</b><small>Rs ${num(x.amt)}</small>` : `<b>Rs ${num(x.amt)}</b><small>${num(x.q)} pcs</small>`}</span>
      <span class="tb"><i style="width:${Math.max(2, (byQ ? x.q : x.amt) / mx * 100)}%"></i></span></div>`).join('')}</div>`
    : '<div class="empty">Is muddat mein koi item nahi bika</div>';
  return `<section class="box" id="tCard"><div class="chH"><b>🏆 Zyada bikne wale items · top 10</b><span class="seg"><button type="button" data-sort="q" class="${byQ ? 'selected' : ''}">Pieces</button><button type="button" data-sort="amt" class="${byQ ? '' : 'selected'}">Rupay</button></span></div>${body}</section>`;
}
function dayBillsHtml(d) {
  const list = billsOf(d);
  if (list === undefined) { loadDayBills(d); return '<div class="empty">⏳ Bills load ho rahe hain…</div>'; }
  if (list === 'wait') return '<div class="empty">⏳ Bills load ho rahe hain…</div>';
  if (list === 'err') return `<div class="empty">📴 Internet nahi — bills load nahi huay <button type="button" class="x" data-rebill="${d}">↻ Dobara</button></div>`;
  return list.length ? list.map(s => `<div class="it"><span><b>#${esc(s.no)}</b> · ${new Date(s.at).toLocaleTimeString('en-PK')}${s.customer ? ' · ' + esc(s.customer) : ''}<small>${(s.lines || []).map(l => `${esc(l.name)}${l.size || l.color ? ' ' + esc([l.size, l.color].filter(Boolean).join('/')) : ''} ×${num(l.qty)}`).join(', ')}</small></span>
    <span style="text-align:right"><b>Rs ${num(s.total)}</b><br><button type="button" class="x" data-rp="${s.id}">🖨</button> <button type="button" class="x" data-sh="${s.id}" title="Share">📤</button>${s.date === today() ? ` <button type="button" class="x danger" data-void="${s.id}">Wapas</button>` : ''}</span></div>`).join('')
    : '<div class="empty">Koi bill nahi</div>';
}
function dayBox(days) {
  const t = today(), kal = daysAgo(1);
  const rows = days.slice().reverse().map(d => ({ d, a: dayStat(d) })).filter(x => x.a && x.a[1] > 0);
  const body = rows.length ? rows.map(({ d, a }) => { const op = rep.open.has(d);
    return `<div class="dayBox${op ? ' open' : ''}"><button type="button" class="dayRow" data-day="${d}" aria-expanded="${op}"><span><b>${d === t ? 'Aaj · ' : d === kal ? 'Kal · ' : ''}${esc(dayName(d, d.slice(0, 4) !== t.slice(0, 4)))}</b><small>${num(a[1])} bills · ${num(a[2])} pcs</small></span>
      <span class="dr"><b>Rs ${num(a[0])}</b><i>${op ? '▾' : '▸'}</i></span></button>${op ? `<div class="list dayBills">${dayBillsHtml(d)}</div>` : ''}</div>`; }).join('')
    : '<div class="empty">Is muddat mein koi sale nahi</div>';
  return `<section class="box" id="dCard"><div class="chH"><b>🗓 Din-wise hisaab</b><small class="muted">din par tap = us din ke bills</small></div>${body}</section>`;
}
function renderReport(m) {
  const ae = document.activeElement;
  if (ae && ae.type === 'date' && m.contains(ae)) { repHold = true; return; }   // calendar khula hai — band hone par dobara
  repHold = false; hideTip();
  if (rep.pre !== 'custom' && rep.pre !== 'mon') [rep.from, rep.to] = presetRange(rep.pre);
  liveAgg = aggOf(sales30);
  const t = today(), days = listDays(rep.from, rep.to), S = sumDays(days);
  const m0 = monthAdd(t.slice(0, 7), -11) + '-01';
  const chunks = oldChunks(rep.from < m0 ? rep.from : m0, t);   // 12 mahine ka chart + chuni hui muddat
  const off = !navigator.onLine || aggErr === 'offline';
  let note = '';
  if (aggBusy) note = `⏳ Purana hisaab internet se aa raha hai…${aggProg ? ' (' + aggProg + ')' : ''}`;
  else if (chunks.length && off) note = '📴 Internet nahi — pichle 30 din ka hisaab mojood hai. Is se purana hisaab internet aate hi khud aa jayega.';
  else if (chunks.length && aggErr) note = `⚠ Purana hisaab load nahi hua (${esc(aggErr)}). <button type="button" class="x" id="aggRetry">↻ Dobara koshish</button>`;
  const rc = rangeChart(days), nd = days.length;
  const rlabel = nd === 1 ? dayName(rep.from, true) : `${dateName(rep.from)} → ${dateName(rep.to)} · ${nd} din`;
  m.oninput = null;
  m.innerHTML = `<div class="rep">
  <div class="box rfil">
    <div class="rpre">${PRESETS.map(([k, n]) => `<button type="button" data-pre="${k}" class="${rep.pre === k ? 'selected' : ''}">${n}</button>`).join('')}</div>
    <div class="rcal"><label>📅 Kahan se<input type="date" id="rFrom" min="${APP_START}" max="${t}" value="${rep.from}"></label>
    <label>📅 Kahan tak<input type="date" id="rTo" min="${APP_START}" max="${t}" value="${rep.to}"></label></div>
  </div>
  <div id="repNote" class="rnote"${note ? '' : ' hidden'}>${note}</div>
  <div class="rrange">${esc(rlabel)}</div>
  <div class="stat rstat"><div><small>Kul sale</small><strong>Rs ${num(S.t)}</strong></div><div><small>Bills</small><strong>${num(S.b)}</strong></div>
    <div><small>Pieces</small><strong>${num(S.p)}</strong></div><div><small>Average bill</small><strong>Rs ${num(S.b ? Math.round(S.t / S.b) : 0)}</strong></div></div>
  <div class="rcols">
    <div class="rcol">
      <section class="box${S.miss ? ' waiting' : ''}" id="rCard"><div class="chH"><b>${esc(rc.title)}</b></div>${rc.html}${rc.hint ? `<p class="hint">${rc.hint}</p>` : ''}</section>
      ${monthBox()}
    </div>
    <div class="rcol">${topBox(S)}${dayBox(days)}</div>
  </div></div>`;
  m.onclick = e => {
    const tipEl = e.target.closest('[data-tip]');
    if (!tipEl) hideTip();
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.pre) { rep.pre = b.dataset.pre; [rep.from, rep.to] = presetRange(rep.pre); if (rep.from === rep.to) rep.open.add(rep.from); render(); }
    else if (b.dataset.mon) { const ym = b.dataset.mon; rep.pre = 'mon'; rep.from = ym + '-01'; rep.to = ym === today().slice(0, 7) ? today() : monthEnd(ym); render(); $('rCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (b.dataset.day) { const d = b.dataset.day; if (rep.open.has(d)) rep.open.delete(d); else rep.open.add(d); render(); }
    else if (b.dataset.sort) { rep.sort = b.dataset.sort; render(); }
    else if (b.id === 'mTab') { rep.mTable = !rep.mTable; render(); }
    else if (b.id === 'aggRetry') { aggErr = ''; render(); }
    else if (b.id === 'aggFresh') { if (confirm('Purana hisaab dobara internet se laayen? (thora waqt lagega)')) { dayAgg = {}; dayBills.clear(); saveAgg(); aggErr = ''; render(); } }
    else if (b.dataset.rebill) { dayBills.delete(b.dataset.rebill); render(); }
    else if (b.dataset.rp) { const s = findSale(b.dataset.rp); if (s) printReceipt(s); }
    else if (b.dataset.sh) { const s = findSale(b.dataset.sh); if (s) shareReceipt(s); }
    else if (b.dataset.void) voidSale(b.dataset.void);
    else if (tipEl) showTip(tipEl);
  };
  m.onchange = e => {
    const el = e.target; if (el.id !== 'rFrom' && el.id !== 'rTo') return;
    let f = $('rFrom').value || rep.from, to = $('rTo').value || rep.to;
    if (to > t) to = t;
    if (f > to) { if (el.id === 'rFrom') to = f; else f = to; }   // ulti tareekh: dono ek hi din
    rep.pre = 'custom'; rep.from = f; rep.to = to;
    if (f === to) rep.open.add(f);
    el.blur(); render();
  };
  m.onpointerover = e => { const el = e.target.closest('[data-tip]'); if (el && e.pointerType === 'mouse') showTip(el); };
  m.onpointerout = e => { const el = e.target.closest('[data-tip]'); if (el && e.pointerType === 'mouse' && !el.contains(e.relatedTarget)) hideTip(); };
  m.onfocusin = e => { const el = e.target.closest?.('[data-tip]'); if (el && el.matches(':focus-visible')) showTip(el); };
  m.onfocusout = e => {
    if (e.target.closest?.('[data-tip]')) hideTip();
    if (repHold && e.target.type === 'date') setTimeout(() => { if (view === 'history' && isOwner()) render(); }, 0);
  };
  if (chunks.length && !aggBusy && !aggErr && navigator.onLine) setTimeout(() => loadOld(chunks), 0);
}
// tooltip: mouse par hover, mobile par tap. Text sirf textContent se (item naam data hain).
function showTip(el) {
  const tip = $('vtip'); if (!tip) return;
  const [v, l] = String(el.dataset.tip || '').split('|');
  const bv = document.createElement('b'), sl = document.createElement('span');
  bv.textContent = v; sl.textContent = l || '';
  tip.replaceChildren(bv, sl); tip.hidden = false;
  const bar = el.querySelector('.bar'), br = bar ? bar.getBoundingClientRect() : null;
  const r = br && br.height > 2 ? br : el.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const x = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
  let y = r.top - h - 8; if (y < 8) y = r.bottom + 8;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
  document.querySelectorAll('.col.on').forEach(c => c.classList.remove('on')); el.classList.add('on');
}
function hideTip() { const t = $('vtip'); if (t) t.hidden = true; document.querySelectorAll('.col.on').forEach(c => c.classList.remove('on')); }
window.addEventListener('scroll', hideTip, { passive: true });
window.addEventListener('resize', hideTip);

// ---------- ITEMS ----------
let itemQ = '';
function renderItems(m) {
  const q = norm(itemQ);
  const list = items.filter(it => !q || norm(`${it.name} ${it.code} ${it.category}`).includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  m.innerHTML = `<div class="row" style="margin-bottom:8px"><input id="iq" class="grow" placeholder="Item dhoondein" value="${esc(itemQ)}"><button class="primary" id="add">+ Naya item</button></div>
  <div class="box list">${list.length ? list.map(it => { const vs = it.variants || []; const st = vs.length ? vs.reduce((n, v) => n + (Number(v.stock) || 0), 0) : Number(it.stock) || 0;
    const allBc = vs.length ? vs.every(v => String(v.barcode || '').trim()) : !!String(it.barcode || '').trim();
    return `<div class="it${it.active === false ? ' zero' : ''}" style="${it.active === false ? 'opacity:.5' : ''}"><span><b>${esc(it.name)}</b>${it.active === false ? ' <span class="chip">band</span>' : ''}<small>${esc(it.code || '')}${it.category ? ' · ' + esc(it.category) : ''} · Rs ${num(it.rate)}${it.prate ? ' · khareed ' + num(it.prate) : ''}</small>
      <small>${vs.length ? vs.map(v => `<span class="chip">${esc(vLabel(v) || '-')}: ${num(v.stock)}</span>`).join('') : 'stock ' + num(st)}</small></span>
      <span class="itR"><b>${num(st)}</b><span class="itBtns"><button class="bcChip${allBc ? ' ok' : ''}" data-bc="${it.id}" title="Barcode label print">🏷 Barcode${allBc ? ' ✓' : ''}</button><button class="x" data-edit="${it.id}">Edit</button></span></span></div>`; }).join('') : '<div class="empty">Koi item nahi</div>'}</div>`;
  $('iq').oninput = e => { itemQ = e.target.value; renderItems(m); $('iq').focus(); $('iq').setSelectionRange(itemQ.length, itemQ.length); };
  m.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'add') itemForm(null); if (b.dataset.edit) itemForm(items.find(x => x.id === b.dataset.edit)); if (b.dataset.bc) labelSheet(b.dataset.bc); };
}
function itemForm(it) {
  const sizes = it ? [...new Set((it.variants || []).map(v => v.size).filter(Boolean))].join(', ') : '';
  const colors = it ? [...new Set((it.variants || []).map(v => v.color).filter(Boolean))].join(', ') : '';
  modal(it ? 'Item edit' : 'Naya item', `<form id="itf">
    <label>Naam*<input name="name" required value="${esc(it?.name || '')}"></label>
    <div class="row"><label class="grow">Code<input name="code" value="${esc(it?.code || '')}"></label>
    <label class="grow">Category<select name="category"><option value="">—</option>${cats.map(c => `<option${it?.category === c.name ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div>
    <div class="row"><label class="grow">Sale rate*<input name="rate" type="number" step="any" required value="${it?.rate ?? ''}"></label>
    <label class="grow">Khareed rate<input name="prate" type="number" step="any" value="${it?.prate ?? ''}"></label></div>
    <label>Sizes (comma se, jaise: S, M, L, XL ya 32, 34)<input name="sizes" value="${esc(sizes)}"></label>
    <label>Colors (comma se, jaise: Black, Blue, White)<input name="colors" value="${esc(colors)}"></label>
    <p class="muted" style="font-size:13px">Sizes/colors likh kar <b>"Variants banao"</b> dabayein — har size×color ki line banegi. Kuch na likhein to ek hi stock hoga.</p>
    <button type="button" id="mkv">Variants banao</button>
    <div id="vbox" style="margin-top:8px"></div>
    ${it ? `<label><input type="checkbox" name="active" style="width:auto" ${it.active === false ? '' : 'checked'}> Item chalu hai</label>` : ''}
    <button type="submit" style="margin-top:10px;width:100%">Save item</button>
  </form>`);
  const f = $('itf');
  let vs = it?.variants ? it.variants.map(v => ({ ...v })) : [];
  const vboxDraw = () => {
    $('vbox').innerHTML = vs.length ? `<div class="vgrid"><b>Size</b><b>Color</b><b>Stock</b><b>Barcode / Rate</b>${vs.map((v, i) => `<span>${esc(v.size || '-')}</span><span>${esc(v.color || '-')}</span>
      <input type="number" step="any" data-vs="${i}" value="${v.stock ?? 0}"><span><input data-vb="${i}" placeholder="barcode" value="${esc(v.barcode || '')}"><input type="number" step="any" data-vr="${i}" placeholder="rate (khali = item)" value="${v.rate ?? ''}"></span>`).join('')}</div>`
      : `<label>Stock (single)<input name="stock" type="number" step="any" value="${it?.stock ?? 0}"></label><label>Barcode<input name="barcode" value="${esc(it?.barcode || '')}"></label>`;
  };
  vboxDraw();
  $('mkv').onclick = () => {
    const S = f.elements.sizes.value.split(',').map(s => s.trim()).filter(Boolean), C = f.elements.colors.value.split(',').map(s => s.trim()).filter(Boolean);
    if (!S.length && !C.length) { vs = []; vboxDraw(); return; }
    const nv = [];
    for (const s of (S.length ? S : [''])) for (const c of (C.length ? C : [''])) { const key = vkey(s, c); const old = vs.find(v => v.key === key); nv.push(old || { key, size: s, color: c, stock: 0, barcode: '' }); }
    vs = nv; vboxDraw();
  };
  f.oninput = e => { const t = e.target; if (t.dataset.vs != null) vs[t.dataset.vs].stock = Number(t.value) || 0; if (t.dataset.vb != null) vs[t.dataset.vb].barcode = t.value.trim(); if (t.dataset.vr != null) vs[t.dataset.vr].rate = t.value === '' ? null : Number(t.value); };
  f.onsubmit = async e => {
    e.preventDefault();
    const d = {
      id: it?.id || uid(), name: f.elements.name.value.trim(), code: f.elements.code.value.trim(), category: f.elements.category.value,
      rate: Number(f.elements.rate.value) || 0, prate: Number(f.elements.prate.value) || 0,
      active: it ? !!f.elements.active?.checked : true, updatedAt: Date.now(), createdAt: it?.createdAt || Date.now()
    };
    if (vs.length) { d.variants = vs.map(v => ({ key: v.key, size: v.size || '', color: v.color || '', stock: Number(v.stock) || 0, barcode: v.barcode || '', ...(v.rate != null && v.rate !== '' ? { rate: Number(v.rate) } : {}) })); d.stock = null; d.barcode = ''; }
    else { d.variants = []; d.stock = Number(f.elements.stock?.value) || 0; d.barcode = (f.elements.barcode?.value || '').trim(); }
    if (!d.name) return toast('Naam likhein');
    try { await setDoc(doc(col('items'), d.id), d); $('dialog').close(); toast('Item save ho gaya'); } catch (err) { toast('Nahi hua: ' + err.message); }
  };
}

// ---------- BARCODE LABELS (v1.5.0) ----------
// Items → "🏷 Barcode" chip → har size/color ka label. Barcode khali ho to print par khud banta hai (8 hindse 2xxxxxxx,
// config/barcode.last) — transaction mein item ka TAAZA data parh kar sirf khali barcode bharte hain (sale ka stock kabhi nahi mitta).
// Print: PC ka program "mg-label" (mg-label.ps1, 127.0.0.1:47920) label ka RAW EPL / ZPL seedha label printer (Zebra) ko deta hai —
// koi print khirki nahi, bill wala Epson waise hi. Label Noor Traders jaisa: 3 label ek qatar, 32x25 mm, gap 3 mm.
// Setting har PC ki apni (localStorage 'mg-lbl'). Ek hi naqsha (lblLayout) se EPL, ZPL aur khirki ka namoona — teeno ek jaise.
const LBL_URL = 'http://127.0.0.1:47920';
const LBL_DEF = { cols: 3, w: 32, h: 25, cg: 3, rg: 3, xo: 0, yo: 0, dens: 10, speed: 3, lang: 'epl', flip: false, printer: '' };
const LBL_LIM = { cols: [1, 4], w: [15, 110], h: [10, 150], cg: [0, 10], rg: [0, 10], xo: [-20, 20], yo: [-20, 20], dens: [0, 15], speed: [1, 6] };
const BC_START = 20000000;
const lblS = () => { let s = {}; try { s = JSON.parse(localStorage.getItem('mg-lbl') || '{}') || {}; } catch {} return { ...LBL_DEF, ...s }; };
const lblSave = s => { try { localStorage.setItem('mg-lbl', JSON.stringify(s)); } catch {} };
const clampN = (v, [a, b], d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };
// Code 128: har symbol ke bar/space ki chaurai (module). Sirf namoona + barcode ko beech mein rakhne ke liye — asal bars printer khud banata hai.
const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112').split(' ');
function code128(txt) {
  const s = String(txt || '');
  if (!s || s.length > 40 || /[^\x20-\x7e]/.test(s)) return '';
  const v = [];
  if (/^\d+$/.test(s) && s.length >= 2) {                  // sirf hindse: Code C (2-2 hindse ek symbol), taaq ho to aakhri hindsa Code B mein
    const ev = s.length % 2 ? s.slice(0, -1) : s;
    v.push(105); for (let i = 0; i < ev.length; i += 2) v.push(Number(ev.slice(i, i + 2)));
    if (ev.length < s.length) v.push(100, s.charCodeAt(s.length - 1) - 32);
  } else { v.push(104); for (const ch of s) v.push(ch.charCodeAt(0) - 32); }
  let sum = v[0]; for (let i = 1; i < v.length; i++) sum += v[i] * i;
  v.push(sum % 103, 106);
  return v.map(x => C128[x]).join('');
}
const modulesOf = p => [...p].reduce((n, d) => n + Number(d), 0);
const EF = { 1: [10, 12], 2: [12, 16], 3: [14, 20], 4: [16, 24] };          // EPL font: [ek harf ki chaurai, unchai] dots (203 dpi)
const ZF = { 1: [16, 13], 2: [21, 17], 3: [25, 20], 4: [30, 24] };          // ZPL font 0: [unchai, chaurai]
const lblTxt = (s, n) => String(s ?? '').replace(/\u00b7/g, '/').replace(/[^\x20-\x7e]/g, ' ').replace(/["\\^~]/g, "'").replace(/\s+/g, ' ').trim().slice(0, n);
function wrapTxt(s, per, max) {
  const out = []; let cur = '';
  for (const w of s.split(' ').filter(Boolean)) {
    const nx = cur ? cur + ' ' + w : w;
    if (nx.length <= per) cur = nx;
    else { if (cur) out.push(cur); if (out.length >= max) { cur = ''; break; } cur = w.slice(0, per); }
  }
  if (cur && out.length < max) out.push(cur);
  return out.slice(0, max);
}
// Ek label ka naqsha (dots, 8 dot = 1 mm). c = qatar mein kaun sa label (0,1,2). Sab cheezein beech mein, upar se neeche:
// dukaan ka naam · item naam (2 line tak) · size/color · Rs rate (bara) · barcode + number
function lblLayout(L, S, c) {
  const D = 8, W = Math.round(S.w * D), H = Math.round(S.h * D), m = 8, inner = W - 2 * m;
  const x0 = Math.round(c * (S.w + S.cg) * D + S.xo * D);
  const per = f => Math.max(1, Math.floor(inner / EF[f][0]));
  const shop = lblTxt(cfg.shopName || 'Mohsin Garments', per(1)).toUpperCase();
  const names = wrapTxt(lblTxt(L.name, 80), per(2), 2);
  const sub = lblTxt(L.sub, per(1));
  const price = L.rate ? lblTxt('Rs ' + num(L.rate), 20) : '';
  const pf = price.length * EF[4][0] <= inner ? 4 : price.length * EF[3][0] <= inner ? 3 : 2;
  const bars = code128(L.code), mods = modulesOf(bars), nw = mods && mods * 2 <= W - 6 ? 2 : 1;   // lamba barcode label ki poori chaurai le sakta hai (patli 1-dot line scan nahi hoti)
  const top = EF[1][1] + 4 + names.length * (EF[2][1] + 2) + 2 + (sub ? EF[1][1] + 4 : 0) + (price ? EF[pf][1] + 6 : 0);
  const bh = bars ? Math.max(24, Math.min(56, H - top - 30)) : 0;
  let y = Math.max(4, Math.round((H - top - (bars ? bh + 22 : 0)) / 2)) + Math.round(S.yo * D);
  const el = [];
  const tx = (s, f) => { el.push({ t: 'tx', s, f, y, x: x0 + m + Math.max(0, Math.round((inner - s.length * EF[f][0]) / 2)), bx: x0 + m, bw: inner }); y += EF[f][1]; };
  tx(shop, 1); y += 4;
  for (const n of names) { tx(n, 2); y += 2; }
  y += 2;
  if (sub) { tx(sub, 1); y += 4; }
  if (price) { tx(price, pf); y += 6; }
  if (bars) el.push({ t: 'bc', s: String(L.code), bars, nw, h: bh, y, x: x0 + Math.max(0, Math.round((W - mods * nw) / 2)), bx: x0 + m, bw: inner });
  return el.map(e => ({ ...e, x: Math.max(0, e.x), y: Math.max(0, e.y), bx: Math.max(0, e.bx) }));
}
// Labels ko qataron mein (S.cols fi qatar); lagatar ek jaisi qatarein = ek hukum "P n" (data chhota, printer tez)
function lblRows(labels, S) {
  const rows = [];
  for (let i = 0; i < labels.length; i += S.cols) {
    const ls = labels.slice(i, i + S.cols), sig = JSON.stringify(ls), last = rows[rows.length - 1];
    if (last && last.sig === sig) last.n++; else rows.push({ labels: ls, n: 1, sig });
  }
  return rows;
}
function eplJob(rows, S) {
  const D = 8, rowW = Math.min(832, S.cols * Math.round(S.w * D) + (S.cols - 1) * Math.round(S.cg * D));
  const out = ['', 'N', 'q' + rowW, `Q${Math.round(S.h * D)},${Math.round(S.rg * D)}`, 'S' + S.speed, 'D' + S.dens, S.flip ? 'ZB' : 'ZT'];
  for (const r of rows) {
    out.push('N');
    r.labels.forEach((L, c) => lblLayout(L, S, c).forEach(e => out.push(e.t === 'tx'
      ? `A${e.x},${e.y},0,${e.f},1,1,N,"${e.s}"`
      : `B${e.x},${e.y},0,1,${e.nw},${e.nw},${e.h},B,"${e.s}"`)));
    out.push('P' + r.n);
  }
  return out.join('\n') + '\n';
}
function zplJob(rows, S) {
  const D = 8, H = Math.round(S.h * D), rowW = Math.min(832, S.cols * Math.round(S.w * D) + (S.cols - 1) * Math.round(S.cg * D));
  const out = ['~SD' + String(Math.round(S.dens * 2)).padStart(2, '0')];
  for (const r of rows) {
    out.push('^XA', '^PW' + rowW, '^LL' + H, '^LH0,0', '^PR' + S.speed, S.flip ? '^POI' : '^PON');
    r.labels.forEach((L, c) => lblLayout(L, S, c).forEach(e => out.push(e.t === 'tx'
      ? `^FO${e.bx},${e.y}^A0N,${ZF[e.f][0]},${ZF[e.f][1]}^FB${e.bw},1,0,C,0^FD${e.s}^FS`
      : `^FO${e.x},${e.y}^BY${e.nw},2,${e.h}^BCN,${e.h},Y,N,N,A^FD${e.s}^FS`)));
    out.push('^PQ' + r.n, '^XZ');
  }
  return out.join('\n') + '\n';
}
// Khirki mein namoona: pehli qatar, asal naap (SVG, wahi naqsha)
function lblPreview(labels, S) {
  const D = 8, W = Math.round(S.w * D), H = Math.round(S.h * D), P = { ...S, xo: 0, yo: 0 };
  const rowW = S.cols * W + (S.cols - 1) * Math.round(S.cg * D);
  let g = '';
  for (let c = 0; c < S.cols; c++) {
    const x0 = Math.round(c * (S.w + S.cg) * D), L = labels[c];
    g += `<rect x="${x0}" y="0" width="${W}" height="${H}" rx="16" fill="${L ? '#fff' : '#f3f5f9'}" stroke="#c3cee0" stroke-width="2"/>`;
    if (!L) continue;
    for (const e of lblLayout(L, P, c)) {
      if (e.t === 'tx') { g += `<text x="${e.x}" y="${e.y + 1}" font-size="${Math.round(EF[e.f][1] * 0.82)}" textLength="${Math.max(1, e.s.length * EF[e.f][0] - 2)}" lengthAdjust="spacingAndGlyphs" dominant-baseline="hanging" font-family="Consolas,'Courier New',monospace" font-weight="700" fill="#111">${esc(e.s)}</text>`; continue; }
      let x = e.x, d = '';
      [...e.bars].forEach((w, i) => { const ww = Number(w) * e.nw; if (i % 2 === 0) d += `M${x} ${e.y}h${ww}v${e.h}h-${ww}z`; x += ww; });
      g += `<path d="${d}" fill="#000" shape-rendering="crispEdges"/><text x="${(e.x + x) / 2}" y="${e.y + e.h + 4}" font-size="14" text-anchor="middle" dominant-baseline="hanging" font-family="Consolas,'Courier New',monospace" fill="#111">${esc(e.s)}</text>`;
    }
  }
  return `<svg class="lbSvg" viewBox="-8 -8 ${rowW + 16} ${H + 16}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Label ka namoona">${g}</svg>`;
}
// ---- PC program (mg-label) se baat ----
let lbAg = { ok: false, at: 0, printers: [], pc: '', v: '', err: '' };
async function lblCall(path, body, ms = 9000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const o = { method: body ? 'POST' : 'GET', cache: 'no-store', signal: ctl.signal, targetAddressSpace: 'loopback' };   // Chrome: isi PC ka program (Local Network Access)
    if (body) { o.body = JSON.stringify(body); o.headers = { 'Content-Type': 'text/plain' }; }
    const r = await fetch(LBL_URL + path, o);
    return await r.json();
  } finally { clearTimeout(t); }
}
async function lnaState() {
  for (const name of ['loopback-network', 'local-network-access', 'local-network']) { try { return (await navigator.permissions.query({ name })).state; } catch {} }
  return '';
}
async function lblPing() {
  try {
    const r = await lblCall('/ping', null, 60000);                   // pehli dafa Chrome "Allow?" poochhta hai — tab tak intezar
    lbAg = { ok: !!r?.ok, at: Date.now(), printers: Array.isArray(r?.printers) ? r.printers.map(String) : [], pc: String(r?.pc || ''), v: String(r?.v || ''), err: '' };
  } catch { const st = await lnaState(); lbAg = { ok: false, at: Date.now(), printers: [], pc: '', v: '', err: st === 'denied' ? 'denied' : st === 'prompt' ? 'prompt' : 'off' }; }
  return lbAg;
}
const lblPickPrinter = (S, list) => (S.printer && list.includes(S.printer)) ? S.printer : (list.find(n => /gk888|zebra|ztc|zdesigner|tlp|lp ?28|label|barcode/i.test(n)) || '');
const b64 = s => btoa(unescape(encodeURIComponent(s)));
// Jin ka barcode khali hai un ko naya number — transaction: config/barcode + item ka taaza data (stock wahi rehta hai)
async function ensureCodes(itemId, keys) {
  const used = new Set();
  for (const it of items) { if (it.barcode) used.add(String(it.barcode).trim()); for (const v of it.variants || []) if (v.barcode) used.add(String(v.barcode).trim()); }
  return runTransaction(db, async tx => {
    const cRef = doc(col('config'), 'barcode'), iRef = doc(col('items'), itemId);
    const c = await tx.get(cRef), s = await tx.get(iRef);
    if (!s.exists()) throw Error('Item nahi mila');
    const d = s.data(), got = {};
    let last = Math.max(BC_START, c.exists() ? Number(c.data().last) || 0 : 0);
    const next = () => { do last++; while (used.has(String(last))); used.add(String(last)); return String(last); };
    if (Array.isArray(d.variants) && d.variants.length) {
      const vs = d.variants.map(v => ({ ...v }));
      for (const v of vs) { if (!String(v.barcode || '').trim() && keys.includes(v.key)) v.barcode = next(); got[v.key] = String(v.barcode || '').trim(); }
      tx.set(iRef, { variants: vs, updatedAt: Date.now() }, { merge: true });
    } else {
      let b = String(d.barcode || '').trim();
      if (!b) { b = next(); tx.set(iRef, { barcode: b, updatedAt: Date.now() }, { merge: true }); }
      got['-|-'] = b;
    }
    tx.set(cRef, { last, at: Date.now() }, { merge: true });
    return got;
  });
}
// ---- Label khirki ----
let LB = null;
$('dialog').addEventListener('close', () => { LB = null; });
const lbSt = (t, k = '') => { const s = $('lbSt'); if (s) { s.textContent = t; s.className = 'lbSt' + (k ? ' ' + k : ''); } };
function labelSheet(itemId) {
  const it = items.find(x => x.id === itemId); if (!it) return;
  const vs = Array.isArray(it.variants) && it.variants.length ? it.variants : [{ key: '-|-', size: '', color: '', stock: Number(it.stock) || 0, barcode: it.barcode || '' }];
  LB = { id: it.id, busy: false, set: false, rows: vs.map(v => { const st = Number(v.stock) || 0;
    return { key: v.key || '-|-', label: vLabel(v), code: String(v.barcode || '').trim(), stock: st, rate: Number(v.rate ?? it.rate) || 0, on: true, n: st > 0 ? Math.min(999, Math.round(st)) : 1 }; }) };
  modal('🏷 Barcode label', `<div class="lb" id="lbRoot">
    <div class="lbTop"><span><b>${esc(it.name)}</b><small>${[it.code, it.category, 'Rs ' + num(it.rate)].filter(Boolean).map(esc).join(' · ')}</small></span><span class="lbPill" id="lbPill">⏳ Printer…</span></div>
    <div id="lbHelp"></div>
    ${LB.rows.length > 1 ? '<div class="lbChips"><button class="lbC" data-lb="all">☑ Sab</button><button class="lbC" data-lb="one">1 har ek</button><button class="lbC" data-lb="stock">📦 Stock jitne</button></div>' : ''}
    <div class="lbList" id="lbList"></div>
    <div class="lbPrev" id="lbPrev"></div>
    <div class="lbFoot"><button class="lbC lbGear" data-lb="set" title="Label setting">⚙</button><span class="lbSt" id="lbSt"></span><button class="primary lbGo" id="lbGo" data-lb="go">🖨 Print</button></div>
    <div class="lbSet" id="lbSet" hidden></div>
  </div>`);
  const root = $('lbRoot');
  root.onclick = lbClick;
  root.oninput = lbInput;
  lbPaintRows(); lbPaintFoot(); lbPingPaint();
}
function lbPaintRows() {
  const box = $('lbList'); if (!box || !LB) return;
  box.innerHTML = LB.rows.map((r, i) => `<div class="lbR${r.on ? '' : ' off'}"><button class="lbK" data-lb="tog" data-i="${i}" aria-label="chuno">${r.on ? '✓' : ''}</button>
    <span class="lbV"><b>${esc(r.label || 'Is item ka label')}</b><small>${r.code ? '▮ ' + esc(r.code) : '⏳ barcode print par banega'} · stock ${num(r.stock)}</small></span>
    <input class="lbN" type="number" min="0" max="999" step="1" inputmode="numeric" data-i="${i}" value="${r.n}" aria-label="kitne label"></div>`).join('');
}
function lbPaintFoot() {
  if (!LB) return; const S = lblS(), it = items.find(x => x.id === LB.id);
  const tot = LB.rows.reduce((n, r) => n + (r.on ? r.n : 0), 0), blank = Math.ceil(tot / S.cols) * S.cols - tot;
  const go = $('lbGo'); if (go) go.textContent = tot ? `🖨 Print · ${tot} label${blank ? ` (${blank} khali)` : ''}` : '🖨 Print';
  const sample = [];
  for (const r of LB.rows) { if (!r.on) continue; for (let k = 0; k < r.n && sample.length < S.cols; k++) sample.push({ name: it?.name || '', sub: r.label, rate: r.rate, code: r.code || String(BC_START) }); }
  const pv = $('lbPrev'); if (pv) pv.innerHTML = sample.length ? lblPreview(sample, S) + `<small>Namoona · ek qatar mein ${S.cols} label · ${S.w}×${S.h} mm${LB.rows.some(r => r.on && !r.code) ? ' · naya number print par banega' : ''}</small>` : '<small>Koi label nahi chuna</small>';
}
async function lbPingPaint() {
  const pill = $('lbPill'), help = $('lbHelp');
  if (pill) { pill.className = 'lbPill'; pill.textContent = '⏳ PC program…'; }
  if (help) help.innerHTML = '<p class="lbHint">⏳ PC ka label program dhoond rahe… Chrome upar poochhe to <b>Allow</b> dabayein.</p>';
  const a = await lblPing(); if (!LB || !$('lbRoot')) return;
  const S = lblS();
  if (a.ok) { const p = lblPickPrinter(S, a.printers); if (p !== S.printer) { S.printer = p; lblSave(S); } }
  lbPaintPill(); if (LB.set) lbPaintSet();
}
function lbPaintPill() {
  const pill = $('lbPill'), help = $('lbHelp'); if (!pill || !help) return; const S = lblS();
  if (lbAg.ok && S.printer) { pill.className = 'lbPill ok'; pill.textContent = '🟢 ' + S.printer; help.innerHTML = ''; }
  else if (lbAg.ok) { pill.className = 'lbPill bad'; pill.textContent = '⚠ Printer chunein'; help.innerHTML = '<div class="lbHelp">PC ka program chal raha hai magar label printer khud nahi mila — ⚙ mein printer ka naam chunein.</div>'; }
  else if (lbAg.err === 'denied') { pill.className = 'lbPill bad'; pill.textContent = '🔒 Chrome ne roka'; help.innerHTML = '<div class="lbHelp">Chrome ne is site ko PC ke program se baat karne se roka hai. Address bar ke baayein 🔒 / ⓘ → <b>Site settings</b> → "Apps on device" / "Local network" → <b>Allow</b>, phir <button class="lbC" data-lb="ping">↻ Dobara</button></div>'; }
  else { pill.className = 'lbPill bad'; pill.textContent = '🔴 PC program nahi mila'; help.innerHTML = '<div class="lbHelp">' + (lbAg.err === 'prompt' ? 'Chrome ne upar ijazat maangi ho to <b>Allow</b> dabayein aur ↻ Dobara. Warna: ' : '') + '<b>Is PC par label program nahi chal raha</b> (ek dafa ka setup):<br>1. <a href="./mg-label-setup.zip" download>⬇ Setup file</a> download karein → Extract.<br>2. <b>MG-LABEL-SETUP.bat</b> par double click → hara "HO GAYA".<br>3. <button class="lbC" data-lb="ping">↻ Dobara dekho</button> — Chrome poochhe to <b>Allow</b>.</div>'; }
}
function lbPaintSet() {
  const box = $('lbSet'); if (!box) return; const S = lblS();
  const nI = (k, lab, step = 1) => `<label>${lab}<input type="number" step="${step}" data-s="${k}" value="${S[k]}"></label>`;
  box.innerHTML = `<div class="lbSetH">Label printer</div>
    <div class="lbChips">${lbAg.printers.length ? lbAg.printers.map(p => `<button class="lbC${p === S.printer ? ' is-in' : ''}" data-lb="pr" data-v="${esc(p)}">${p === S.printer ? '✓ ' : ''}${esc(p)}</button>`).join('') : '<small class="muted">PC program se printers ki list nahi aayi</small>'}</div>
    <div class="lbSetH">Label ka naap — Noor Traders jaisa: 3 · 32×25 mm · gap 3</div>
    <div class="lbGrid">${nI('cols', 'Ek qatar mein')}${nI('w', 'Chaurai mm', 0.5)}${nI('h', 'Unchai mm', 0.5)}${nI('cg', 'Beech gap mm', 0.5)}${nI('rg', 'Neeche gap mm', 0.5)}${nI('xo', '← → khiskao mm', 0.5)}${nI('yo', '↑ ↓ khiskao mm', 0.5)}${nI('dens', 'Gehrai 0-15')}${nI('speed', 'Raftar 1-6')}</div>
    <div class="lbChips"><button class="lbC${S.lang !== 'zpl' ? ' is-in' : ''}" data-lb="lang" data-v="epl">EPL</button><button class="lbC${S.lang === 'zpl' ? ' is-in' : ''}" data-lb="lang" data-v="zpl">ZPL</button><button class="lbC${S.flip ? ' is-in' : ''}" data-lb="flip">↻ Ulta 180°</button><button class="lbC" data-lb="reset">↺ Noor Traders jaisa</button></div>
    <div class="lbChips"><button class="lbC" data-lb="test">🧪 Test label</button><button class="lbC" data-lb="cal">📏 Naap lo (naya roll)</button><a class="lbC" href="./mg-label-setup.zip" download>⬇ PC setup</a></div>
    <p class="lbHint">Label kat raha ho to "← → khiskao" (− = baayein). Halka chhape to Gehrai barhayein. Kuch na chhape ya ajeeb likhai aaye to ZPL chunein. Naya roll lagaya ho to "📏 Naap lo".</p>`;
}
function lbInput(e) {
  const t = e.target; if (!LB) return;
  if (t.classList.contains('lbN')) {
    const r = LB.rows[Number(t.dataset.i)]; if (!r) return;
    r.n = Math.max(0, Math.min(999, Math.round(Number(t.value) || 0)));
    if (r.n > 0 && !r.on) { r.on = true; const row = t.closest('.lbR'); row?.classList.remove('off'); const k = row?.querySelector('.lbK'); if (k) k.textContent = '✓'; }
    lbPaintFoot(); return;
  }
  if (t.dataset.s && t.value !== '' && t.value !== '-') {
    const k = t.dataset.s, S = lblS();
    S[k] = clampN(t.value, LBL_LIM[k], LBL_DEF[k]);
    if (['cols', 'dens', 'speed'].includes(k)) S[k] = Math.round(S[k]);
    lblSave(S); lbPaintFoot();
  }
}
function lbClick(e) {
  const b = e.target.closest('[data-lb]'); if (!b || !LB) return;
  const a = b.dataset.lb, S = lblS();
  if (a === 'tog') { const r = LB.rows[Number(b.dataset.i)]; if (!r) return; r.on = !r.on; if (r.on && !r.n) r.n = 1; lbPaintRows(); lbPaintFoot(); }
  else if (a === 'all') { const on = !LB.rows.every(r => r.on); LB.rows.forEach(r => { r.on = on; if (on && !r.n) r.n = 1; }); lbPaintRows(); lbPaintFoot(); }
  else if (a === 'one') { LB.rows.forEach(r => { r.n = 1; }); lbPaintRows(); lbPaintFoot(); }
  else if (a === 'stock') { LB.rows.forEach(r => { r.n = r.stock > 0 ? Math.min(999, Math.round(r.stock)) : 0; r.on = r.n > 0; }); lbPaintRows(); lbPaintFoot(); }
  else if (a === 'set') { LB.set = !LB.set; $('lbSet').hidden = !LB.set; b.classList.toggle('is-in', LB.set); if (LB.set) lbPaintSet(); }
  else if (a === 'pr') { S.printer = b.dataset.v; lblSave(S); lbPaintSet(); lbPaintPill(); }
  else if (a === 'lang') { S.lang = b.dataset.v === 'zpl' ? 'zpl' : 'epl'; lblSave(S); lbPaintSet(); }
  else if (a === 'flip') { S.flip = !S.flip; lblSave(S); lbPaintSet(); }
  else if (a === 'reset') { lblSave({ ...LBL_DEF, printer: S.printer, lang: S.lang }); lbPaintSet(); lbPaintFoot(); }
  else if (a === 'ping') lbPingPaint();
  else if (a === 'test') lbSend([{ name: 'Test Kurta Shalwar', sub: 'M / White', rate: 2500, code: String(BC_START) }], 'MG test label', true);
  else if (a === 'cal') lbRaw(S.lang === 'zpl' ? '~JC\n' : '\nxa\n', 'MG naap', '⏳ Printer roll ka naap le raha hai (2-3 khali label nikal sakte hain)', '✅ Naap ka hukum chala gaya');
  else if (a === 'go') lbGo();
}
async function lbGo() {
  if (!LB || LB.busy) return;
  const it = items.find(x => x.id === LB.id); if (!it) return lbSt('✕ Item nahi mila', 'bad');
  const pick = LB.rows.filter(r => r.on && r.n > 0);
  if (!pick.length) return lbSt('✕ Koi label nahi chuna', 'bad');
  const tot = pick.reduce((n, r) => n + r.n, 0);
  if (tot > 300 && !confirm(`${tot} label chhapne hain — theek hai?`)) return;
  if (!lbAg.ok) { await lbPingPaint(); if (!lbAg.ok) return lbSt('✕ PC ka label program nahi mila — upar hidayat dekhein', 'bad'); }
  if (!lblS().printer) return lbSt('✕ ⚙ mein label printer chunein', 'bad');
  LB.busy = true; const go = $('lbGo'); if (go) go.disabled = true;
  try {
    const need = pick.filter(r => !r.code).map(r => r.key);
    if (need.length) {
      lbSt('⏳ Naye barcode ban rahe…');
      let got;
      try { got = await ensureCodes(it.id, need); }
      catch (err) { lbSt('✕ Barcode save nahi hua (internet?) — ' + (err.message || err), 'bad'); return; }
      LB.rows.forEach(r => { if (got[r.key]) r.code = got[r.key]; });
      lbPaintRows();
    }
    const bad = pick.find(r => !code128(r.code) || /["\\^~]/.test(r.code));
    if (bad) { lbSt(`✕ Barcode "${bad.code}" label par nahi chhap sakta — Edit mein theek karein`, 'bad'); return; }
    const labels = [];
    for (const r of pick) for (let k = 0; k < r.n; k++) labels.push({ name: it.name, sub: r.label, rate: r.rate, code: r.code });
    await lbSend(labels, 'MG ' + lblTxt(it.name, 30));
  } finally { if (LB) LB.busy = false; const g = $('lbGo'); if (g) g.disabled = false; lbPaintFoot(); }
}
async function lbSend(labels, docName, fill = false) {
  const S = lblS();
  if (fill) while (labels.length < S.cols) labels.push(labels[0]);
  const data = (S.lang === 'zpl' ? zplJob : eplJob)(lblRows(labels, S), S);
  return lbRaw(data, docName, `⏳ ${labels.length} label printer ko ja rahe…`, `✅ ${labels.length} label printer ko chale gaye`);
}
async function lbRaw(data, docName, wait, done) {
  if (!lbAg.ok) { await lbPingPaint(); if (!lbAg.ok) { lbSt('✕ PC ka label program nahi mila', 'bad'); return false; } }
  const S = lblS();
  if (!S.printer) { lbSt('✕ ⚙ mein label printer chunein', 'bad'); return false; }
  lbSt(wait);
  try {
    const r = await lblCall('/print', { printer: S.printer, data: b64(data), doc: docName }, 20000);
    if (r && r.ok) { lbSt(done, 'ok'); return true; }
    lbSt('✕ ' + (r?.err || 'Print nahi hua'), 'bad'); return false;
  } catch { lbAg.ok = false; lbPaintPill(); lbSt('✕ PC program se rabta nahi hua', 'bad'); return false; }
}
window.__mgLbl = { code128, modulesOf, lblLayout, lblRows, eplJob, zplJob, lblPreview, lblS };   // jaanch ke liye (console)

// ---------- CATEGORIES ----------
function renderCats(m) {
  m.innerHTML = `<form id="cf" class="row" style="margin-bottom:8px"><input name="name" class="grow" placeholder="Nayi category (jaise Shirt, Pant, Kids)" required><button type="submit">+ Add</button></form>
  <div class="box list">${cats.length ? cats.map(c => `<div class="it"><span><b>${esc(c.name)}</b><small>${items.filter(i => i.category === c.name).length} items</small></span><button class="x danger" data-dc="${c.id}">Delete</button></div>`).join('') : '<div class="empty">Koi category nahi</div>'}</div>`;
  $('cf').onsubmit = async e => { e.preventDefault(); const name = e.target.elements.name.value.trim(); if (!name) return; if (cats.some(c => norm(c.name) === norm(name))) return toast('Pehle se hai'); await setDoc(doc(col('categories'), uid()), { name, createdAt: Date.now() }); e.target.reset(); };
  m.onclick = async e => { const b = e.target.closest('[data-dc]'); if (!b) return; const c = cats.find(x => x.id === b.dataset.dc); if (c && confirm(`"${c.name}" delete karein? Items rahenge, sirf category hategi.`)) await deleteDoc(doc(col('categories'), c.id)); };
}

// ---------- SETTINGS ----------
function renderSettings(m) {
  const chk = cfg.showLogo !== false ? ' checked' : '';
  m.innerHTML = `<form id="sf" class="box"><b>Dukaan ki details (rasid par chhapti hain)</b>
    <label>Dukaan ka naam<input name="shopName" value="${esc(cfg.shopName || '')}"></label>
    <label>Tagline (naam ke neeche, chhoti line)<input name="tagline" value="${esc(cfg.tagline || '')}" placeholder="e.g. Premium Menswear & Fabrics"></label>
    <label>Address<input name="address" value="${esc(cfg.address || '')}"></label>
    <div class="row"><label class="grow">Phone 1<input name="phone" value="${esc(cfg.phone || '')}"></label><label class="grow">Phone 2 / WhatsApp<input name="phone2" value="${esc(cfg.phone2 || '')}"></label></div>
    <label>Notes (rasid ke aakhir mein, e.g. wapsi/tabdeeli ki policy)<textarea name="notes" rows="3">${esc(cfg.notes || '')}</textarea></label>
    <label>Rasid ke neeche ki line<input name="footer" value="${esc(cfg.footer || '')}"></label>
    <div class="row"><label class="grow" style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="showLogo" style="width:auto"${chk}> Logo rasid par chhapo</label>
    <label class="grow">Printer paper<select name="paper"><option value="80"${cfg.paper !== '58' ? ' selected' : ''}>80mm (Epson TM-T88V)</option><option value="58"${cfg.paper === '58' ? ' selected' : ''}>58mm</option></select></label></div>
    <div class="row"><label class="grow">Print chaurai (mm) — khali = khud (80mm par 72)<input name="pwidth" type="number" step="0.5" min="30" max="80" value="${esc(cfg.pwidth ?? '')}" placeholder="${printGeom().pw}"></label>
    <label class="grow">Left shift (mm) — left katay to barhayein<input name="shift" type="number" step="0.5" min="-10" max="20" value="${esc(cfg.shift ?? '')}" placeholder="${printGeom().sh}"></label></div>
    <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="directChk" style="width:auto"${directPrint() ? ' checked' : ''}> Save par seedha print — popup nahi (sirf is device par)</label>
    <div class="row"><button type="submit">Save</button><button type="button" id="testPrint">🖨 Test print</button></div></form>
  <div class="box muted" style="font-size:13px"><b>Epson TM-T88V printer (PC/Chrome):</b> Windows mein Epson TM-T88V ka driver install ho aur <b>Default printer</b> yahi ho (Settings → Bluetooth & devices → Printers → EPSON TM-T88V → Set as default; "Let Windows manage my default printer" band).<br><br>
  <b>Chrome ka preview band karne ke liye (ek dafa):</b><br>1. Desktop par Chrome ka shortcut → Right click → Properties.<br>2. <b>Target</b> ke aakhir mein ek space de kar likhein: <code>--kiosk-printing</code><br>
  (misaal: <code>"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --kiosk-printing</code>)<br>3. OK → Chrome poora band karein (neeche tray se bhi) → isi shortcut se app kholein.<br>Ab bill bina preview seedha printer par niklega.<br><br><b>Print halka aaye:</b> printer-dark.bat (alag file) chalayein — printer ki density 120% ho jati hai.<br><br>
  Bill ka left kinara katay to "Left shift" 1-2 mm barhayein, right katay to kam karein. Phir "Test print".</div>
  <form id="pf" class="box"><label>Mulazim ka PIN (4-6 hindse)<input name="pin" inputmode="numeric" minlength="4" maxlength="6" placeholder="naya PIN"></label><button type="submit">PIN save</button>
  <p class="muted" style="font-size:13px">Mulazim is PIN se login karke sirf Sale aur aaj ki Sales dekh sakta hai. Items, category aur settings sirf malik.</p></form>
  <div class="box"><b>Backup</b><p class="muted" style="font-size:13px">Saare items aur aaj ki sales ki JSON file.</p><button id="bk">⬇ Backup download</button></div>`;
  const readForm = f => ({ shopName: f.elements.shopName.value.trim(), tagline: f.elements.tagline.value.trim(), address: f.elements.address.value.trim(), phone: f.elements.phone.value.trim(), phone2: f.elements.phone2.value.trim(), notes: f.elements.notes.value.trim(), footer: f.elements.footer.value.trim(), showLogo: f.elements.showLogo.checked, paper: f.elements.paper.value, pwidth: f.elements.pwidth.value.trim(), shift: f.elements.shift.value.trim() });
  const saveDirect = () => localStorage.setItem('mg-direct-print', $('directChk').checked ? '1' : '0');
  $('sf').onsubmit = async e => { e.preventDefault(); const d = readForm(e.target); await setDoc(doc(col('config'), 'shop'), d, { merge: true }); cfg = { ...cfg, ...d }; saveDirect(); paintBrand(); toast('Save ho gaya'); };
  $('testPrint').onclick = () => { cfg = { ...cfg, ...readForm($('sf')) }; saveDirect(); printReceipt({ no: 'TEST', at: Date.now(), customer: 'Test', lines: [{ name: 'Kurta (sample)', size: 'L', color: 'White', qty: 1, rate: 2500, disc: 0 }, { name: 'Shalwar', qty: 2, rate: 900, disc: 100 }], disc: 0, total: 4200, paid: 5000, change: 800 }); };
  $('pf').onsubmit = async e => { e.preventDefault(); const pin = e.target.elements.pin.value.trim(); if (!/^\d{4,6}$/.test(pin)) return toast('4-6 hindse ka PIN likhein');
    const k = await pinKey(pin);
    // purani keys band, nayi chalu (mulazim ke purane login bhi band ho jate hain)
    const old = await getDoc(doc(col('config'), 'staffKey')).catch(() => null);
    const prev = old?.exists() ? old.data().key : '';
    if (prev && prev !== k) await setDoc(doc(col('keys'), prev), { active: false, endedAt: Date.now() }, { merge: true });
    await setDoc(doc(col('keys'), k), { active: true, createdAt: Date.now() });
    await setDoc(doc(col('config'), 'staffKey'), { key: k, updatedAt: Date.now() });
    e.target.reset(); toast('PIN save ho gaya'); };
  $('bk').onclick = () => { const blob = new Blob([JSON.stringify({ at: new Date().toISOString(), items, categories: cats, salesToday: sales, cfg }, null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `mohsin-garments-${today()}.json`; a.click(); };
}


// ---------- Version + auto update ----------
const APP_VERSION = '1.5.0';
let newVersion = '', swWaiting = null, snoozeUntil = 0;
paintBrand();
const setVerText = () => { const v = $('verNow'); if (v) v.textContent = 'Mohsin Garments POS v' + APP_VERSION; };
setVerText();

function showUpdateBar(ver) {
  if (Date.now() < snoozeUntil) return;
  const bar = $('updateBar'); if (!bar) return;
  $('updateMsg').textContent = ver ? `Naya version ${ver} aa gaya hai` : 'Naya version tayyar hai';
  bar.hidden = false;
}
$('updateLater').onclick = () => { $('updateBar').hidden = true; snoozeUntil = Date.now() + 30 * 60000; };
$('updateNow').onclick = async () => {
  if (cart.length && !confirm('Bill abhi khula hai. Update karne par bill saaf ho jayega. Aage barhein?')) return;
  try { const regs = await navigator.serviceWorker?.getRegistrations?.() || []; for (const r of regs) { r.waiting?.postMessage('skip-waiting'); await r.update(); } } catch {}
  location.reload(true);
};
$('checkUpdate').onclick = async () => { toast('Dekh rahe hain…'); const v = await checkVersion(true); if (!v) toast('App pehle se nayi hai (v' + APP_VERSION + ')'); };

async function checkVersion(loud) {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return '';
    const d = await r.json();
    const v = String(d.version || '');
    if (v && v !== APP_VERSION) { newVersion = v; if (loud) snoozeUntil = 0; showUpdateBar(v); return v; }
    return '';
  } catch { return ''; }
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { swWaiting = w; showUpdateBar(newVersion); } });
    });
    setInterval(() => reg.update().catch(() => {}), 15 * 60000);
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
checkVersion(false);
setInterval(() => checkVersion(false), 15 * 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(false); });
