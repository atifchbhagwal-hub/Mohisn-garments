// Mohsin Garments POS — v1.4.0
// Sale (cash), items with size/color variants, categories, sales history + sales hisaab (charts), receipt print/share.
import { firebaseConfig, OWNER_EMAILS, SHOP_ID } from './config.js?v=1.4.0';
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
    return `<div class="it${it.active === false ? ' zero' : ''}" style="${it.active === false ? 'opacity:.5' : ''}"><span><b>${esc(it.name)}</b>${it.active === false ? ' <span class="chip">band</span>' : ''}<small>${esc(it.code || '')}${it.category ? ' · ' + esc(it.category) : ''} · Rs ${num(it.rate)}${it.prate ? ' · khareed ' + num(it.prate) : ''}</small>
      <small>${vs.length ? vs.map(v => `<span class="chip">${esc(vLabel(v) || '-')}: ${num(v.stock)}</span>`).join('') : 'stock ' + num(st)}</small></span>
      <span><b>${num(st)}</b><br><button class="x" data-edit="${it.id}">Edit</button></span></div>`; }).join('') : '<div class="empty">Koi item nahi</div>'}</div>`;
  $('iq').oninput = e => { itemQ = e.target.value; renderItems(m); $('iq').focus(); $('iq').setSelectionRange(itemQ.length, itemQ.length); };
  m.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'add') itemForm(null); if (b.dataset.edit) itemForm(items.find(x => x.id === b.dataset.edit)); };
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
const APP_VERSION = '1.4.0';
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
