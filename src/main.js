// Interfaccia dell'app: routing, viste, form. Tutto il testo e' in italiano.
import * as B from './backend.js';
import { esc, round2, round6, todayISO, fmtMoney, fmtNum, fmtDate, fmtDayLong, parseAmount, firstGrapheme } from './util.js';
import { DEFAULT_CATEGORIES, currencyOptions } from './currencies.js';
import { computeBalances, settlements, categoryTotals, sortExpenses } from './calc.js';
import { getRate } from './rates.js';
import { exportPdf, exportCsv } from './export.js';
import { fileToCover, isCover } from './image.js';
import { readReceipt } from './receipt.js';

const $ = (id) => document.getElementById(id);
const COLORS = ['#0f766e', '#f59e0b', '#3b82f6', '#ef4444', '#8b5cf6', '#10b981', '#ec4899', '#64748b', '#f97316', '#06b6d4', '#84cc16', '#a855f7'];

const state = {
  auth: 'loading', // loading | setup | out | in | denied
  user: null,
  loginError: '',
  groups: null,
  gid: null,
  expenses: null,
  payments: null,
  pending: { g: false, e: false, p: false },
  filters: { from: '', to: '', cat: '', paidBy: '', type: '' },
  summaryType: 'all',
  joinPreview: undefined,
  joining: null,
  online: navigator.onLine,
};
const unsubs = { groups: null, exp: null, pay: null };

// ---------- Helpers ----------

const currentGroup = () => (state.groups || []).find((g) => g.id === state.gid) || null;
const nameOf = (g, uid) => g.members?.[uid]?.name || 'Sconosciuto';
const catOf = (g, id) => (g.categories || []).find((c) => c.id === id) || { id, name: 'Categoria eliminata', icon: '🏷️' };
const money = (g, n) => fmtMoney(n, g.baseCurrency);
const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();
const inviteLink = (gid) => `${location.origin}${location.pathname}#/join/${gid}`;

function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), ms);
}

function lastUsed(gid) {
  try {
    return JSON.parse(localStorage.getItem('last:' + gid)) || {};
  } catch (e) {
    return {};
  }
}
function setLastUsed(gid, v) {
  try {
    localStorage.setItem('last:' + gid, JSON.stringify(v));
  } catch (e) {
    /* ignora */
  }
}

// ---------- Sheet (finestra dal basso) con supporto al tasto Indietro di Android ----------

let sheetOpen = false;
let sheetPushed = false;

function openSheet(html) {
  const m = $('modal');
  m.innerHTML = `<div class="backdrop" data-action="close-sheet"></div><div class="sheet" role="dialog">${html}</div>`;
  m.classList.add('open');
  document.body.classList.add('noscroll');
  if (!sheetOpen) {
    history.pushState({ sheet: 1 }, '', location.href);
    sheetPushed = true;
  }
  sheetOpen = true;
}

function closeSheetDom() {
  $('modal').classList.remove('open');
  $('modal').innerHTML = '';
  document.body.classList.remove('noscroll');
}

function closeSheet(then) {
  if (!sheetOpen) return then && then();
  sheetOpen = false;
  closeSheetDom();
  if (sheetPushed) {
    sheetPushed = false;
    window.addEventListener('popstate', function h() {
      window.removeEventListener('popstate', h);
      then && then();
    });
    history.back();
  } else then && then();
}

window.addEventListener('popstate', () => {
  if (sheetOpen) {
    sheetOpen = false;
    sheetPushed = false;
    closeSheetDom();
  }
});

// ---------- Routing e sottoscrizioni ----------

function parseRoute() {
  const p = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (p[0] === 'g' && p[1]) return { name: 'group', gid: p[1], tab: ['spese', 'riepilogo', 'viaggio'].includes(p[2]) ? p[2] : 'spese' };
  if (p[0] === 'join' && p[1]) return { name: 'join', gid: p[1] };
  return { name: 'home' };
}

function unsubscribeGroupData() {
  unsubs.exp && unsubs.exp();
  unsubs.pay && unsubs.pay();
  unsubs.exp = unsubs.pay = null;
  state.expenses = state.payments = null;
  state.pending.e = state.pending.p = false;
}

function onRoute() {
  const r = parseRoute();
  if (state.auth !== 'in') return render();
  if (r.name === 'group') {
    if (state.gid !== r.gid) {
      unsubscribeGroupData();
      state.gid = r.gid;
      state.filters = { from: '', to: '', cat: '', paidBy: '', type: '' };
      state.summaryType = 'all';
      unsubs.exp = watchRetry(
        (cb, err) => B.watchExpenses(r.gid, cb, err),
        (list, meta) => {
          state.expenses = list;
          state.pending.e = meta.pending;
          render();
        }
      );
      unsubs.pay = watchRetry(
        (cb, err) => B.watchPayments(r.gid, cb, err),
        (list, meta) => {
          state.payments = list;
          state.pending.p = meta.pending;
          render();
        }
      );
    }
  } else {
    if (state.gid) {
      unsubscribeGroupData();
      state.gid = null;
    }
    if (r.name === 'join') {
      state.joinPreview = undefined;
      B.getGroupPreview(r.gid)
        .then((p) => {
          state.joinPreview = p;
          render();
        })
        .catch(() => {
          state.joinPreview = null;
          render();
        });
    }
  }
  render();
}

// Un ascolto Firestore rifiutato si ferma per sempre. Subito dopo la creazione di un viaggio il server puo' non averlo
// ancora registrato e rifiutare la richiesta: qui si riprova per alcuni secondi prima di segnalare l'errore.
function watchRetry(start, onData) {
  let attempts = 0;
  let stopped = false;
  let unsub = null;
  let timer = null;
  const go = () => {
    unsub = start(
      (list, meta) => {
        attempts = 0;
        onData(list, meta);
      },
      (err) => {
        if (stopped) return;
        if (err && err.code === 'permission-denied' && attempts < 6) {
          attempts += 1;
          timer = setTimeout(go, 1000 * attempts);
        } else syncError(err);
      }
    );
  };
  go();
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsub && unsub();
  };
}

function syncError(err) {
  console.warn('Errore di sincronizzazione', err);
  if (err && err.code === 'permission-denied') toast('Accesso negato a questo viaggio');
}

function subscribeGroups(uid) {
  unsubs.groups && unsubs.groups();
  unsubs.groups = B.watchGroups(
    uid,
    (list, meta) => {
      state.groups = list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      state.pending.g = meta.pending;
      if (state.joining && list.some((g) => g.id === state.joining)) state.joining = null;
      render();
    },
    (err) => {
      if (err && err.code === 'permission-denied') {
        state.auth = 'denied';
        render();
      } else syncError(err);
    }
  );
}

// ---------- Rendering ----------

function render() {
  const y = window.scrollY;
  const app = $('app');
  let html = '';
  if (state.auth === 'loading') html = loadingView();
  else if (state.auth === 'setup') html = setupView();
  else if (state.auth === 'out') html = loginView();
  else if (state.auth === 'denied') html = deniedView();
  else {
    const r = parseRoute();
    if (r.name === 'join') html = joinView(r.gid);
    else if (r.name === 'group') html = groupView(r);
    else html = homeView();
  }
  app.innerHTML = html;
  window.scrollTo(0, y);
}

const loadingView = () => `<div class="center-screen"><div class="spinner"></div></div>`;

const setupView = () => `
  <div class="center-screen">
    <div class="logo">🛠️</div>
    <h1>Configurazione mancante</h1>
    <p class="muted">Apri il file <b>firebase-config.js</b> e inserisci i dati del tuo progetto Firebase, poi ricarica la pagina. I passaggi sono nel file README.</p>
  </div>`;

const loginView = () => `
  <div class="center-screen">
    <div class="logo">💸</div>
    <h1>Spese di viaggio</h1>
    <p class="muted">Conti di viaggio condivisi, semplici e chiari.</p>
    <button class="btn primary big" data-action="login">Accedi con Google</button>
    ${state.loginError ? `<p class="err">${esc(state.loginError)}</p>` : ''}
  </div>`;

const deniedView = () => `
  <div class="center-screen">
    <div class="logo">🔒</div>
    <h1>Accesso non autorizzato</h1>
    <p class="muted">L'account <b>${esc(state.user?.email || '')}</b> non è abilitato a usare questa app. Esci e accedi con l'account autorizzato.</p>
    <button class="btn" data-action="logout">Esci</button>
  </div>`;

function syncChip() {
  if (!state.online) return `<span class="chip warn">Offline</span>`;
  if (state.pending.g || state.pending.e || state.pending.p) return `<span class="chip">Sincronizzo…</span>`;
  return '';
}

function header(title, { back, sub } = {}) {
  return `<header class="top">
    ${back ? `<a class="icon-btn" href="${back}" aria-label="Indietro">←</a>` : ''}
    <div class="grow"><h1>${esc(title)}</h1>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>
    ${syncChip()}
  </header>`;
}

// ----- Home -----

function homeView() {
  const list = state.groups;
  let body;
  if (list === null) body = `<div class="center-inline"><div class="spinner"></div></div>`;
  else if (!list.length) body = `<div class="empty">Nessun viaggio ancora.<br>Creane uno oppure entra con un invito.</div>`;
  else
    body = list
      .map(
        (g) => `<a class="card group-card" href="#/g/${esc(g.id)}/spese">
          ${isCover(g.cover) ? `<img class="gc-thumb" src="${esc(g.cover)}" alt="" />` : `<div class="gc-ico">🧳</div>`}
          <div class="grow"><b>${esc(g.name)}</b>
          <small>${(g.memberUids || []).map((u) => esc(nameOf(g, u))).join(' e ')} · ${esc(g.baseCurrency)}</small></div>
          <span class="chev">›</span></a>`
      )
      .join('');
  return `
    <header class="top">
      <div class="grow"><h1>I miei viaggi</h1></div>
      ${syncChip()}
      <button class="icon-btn avatar-btn" data-action="account" aria-label="Account">${esc(initial(state.user?.name))}</button>
    </header>
    <main class="page">
      ${body}
      <button class="btn link" data-action="enter-invite">Ho un invito</button>
    </main>
    <button class="fab ext" data-action="new-group">+ Nuovo viaggio</button>`;
}

// ----- Invito -----

function joinView(gid) {
  const known = (state.groups || []).find((g) => g.id === gid);
  if (known) {
    setTimeout(() => (location.hash = `#/g/${gid}/spese`), 0);
    return loadingView();
  }
  const p = state.joinPreview;
  let body;
  if (p === undefined || state.groups === null) body = `<div class="spinner"></div>`;
  else if (p === null) body = `<h1>Invito non valido</h1><p class="muted">Il viaggio non esiste oppure il tuo account non è autorizzato.</p><a class="btn" href="#/">Torna ai viaggi</a>`;
  else
    body = `<div class="logo">🧳</div><h1>${esc(p.name)}</h1>
      <p class="muted">Sei stato invitato a questo viaggio insieme a ${(p.memberUids || []).map((u) => esc(nameOf(p, u))).join(', ')}.</p>
      <button class="btn primary big" data-action="join" data-gid="${esc(gid)}">Unisciti al viaggio</button>
      <a class="btn link" href="#/">Annulla</a>`;
  return `<div class="center-screen">${body}</div>`;
}

// ----- Viaggio -----

function groupView(r) {
  const g = currentGroup();
  if (state.groups === null || (!g && state.joining === r.gid)) return loadingView();
  if (!g)
    return `<div class="center-screen"><div class="logo">🔍</div><h1>Viaggio non trovato</h1>
      <p class="muted">Non esiste oppure non fai parte di questo viaggio.</p><a class="btn" href="#/">Torna ai viaggi</a></div>`;
  if (state.expenses === null || state.payments === null) return header(g.name, { back: '#/' }) + `<div class="center-inline"><div class="spinner"></div></div>`;

  let body;
  if (r.tab === 'riepilogo') body = summaryTab(g);
  else if (r.tab === 'viaggio') body = settingsTab(g);
  else body = expensesTab(g);

  const tab = (t, ico, label) => `<a href="#/g/${esc(g.id)}/${t}" class="${r.tab === t ? 'on' : ''}"><span class="ti">${ico}</span><span>${label}</span></a>`;
  return `${header(g.name, { back: '#/', sub: `Valuta base ${g.baseCurrency}` })}
    <main class="page">${body}</main>
    ${r.tab !== 'viaggio' ? `<button class="fab" data-action="new-expense" aria-label="Aggiungi spesa">+</button>` : ''}
    <nav class="tabbar">${tab('spese', '🧾', 'Spese')}${tab('riepilogo', '📊', 'Riepilogo')}${tab('viaggio', '⚙️', 'Viaggio')}</nav>`;
}

function filterLabels(g) {
  const f = state.filters;
  const out = [];
  if (f.from) out.push('dal ' + fmtDate(f.from));
  if (f.to) out.push('al ' + fmtDate(f.to));
  if (f.cat) out.push(catOf(g, f.cat).name);
  if (f.paidBy) out.push('pagato da ' + nameOf(g, f.paidBy));
  if (f.type) out.push(f.type === 'group' ? 'solo gruppo' : 'solo personali');
  return out;
}

function filteredExpenses() {
  const f = state.filters;
  return sortExpenses(
    state.expenses.filter(
      (e) =>
        (!f.from || e.date >= f.from) &&
        (!f.to || e.date <= f.to) &&
        (!f.cat || e.categoryId === f.cat) &&
        (!f.paidBy || e.paidBy === f.paidBy) &&
        (!f.type || (e.type || 'group') === f.type)
    )
  );
}

function expensesTab(g) {
  const list = filteredExpenses();
  const labels = filterLabels(g);
  const total = round2(list.reduce((s, e) => s + (Number(e.amountBase) || 0), 0));
  let rows = '';
  let curDay = null;
  let dayHtml = '';
  const flush = () => {
    if (curDay) rows += dayHtml;
  };
  const dayTotals = {};
  list.forEach((e) => (dayTotals[e.date] = (dayTotals[e.date] || 0) + (Number(e.amountBase) || 0)));
  for (const e of list) {
    if (e.date !== curDay) {
      flush();
      curDay = e.date;
      dayHtml = `<div class="day"><span>${esc(fmtDayLong(e.date))}</span><span>${esc(money(g, dayTotals[e.date]))}</span></div>`;
    }
    const c = catOf(g, e.categoryId);
    dayHtml += `<button class="row-item" data-action="open-expense" data-id="${esc(e.id)}">
      <span class="ico">${esc(c.icon)}</span>
      <span class="grow"><b>${esc(e.description || c.name)}</b>
        <small>${esc(c.name)} · ${esc(nameOf(g, e.paidBy))}${e.type === 'personal' ? ' <span class="badge">Personale</span>' : ''}</small></span>
      <span class="amt"><b>${esc(fmtMoney(e.amount, e.currency))}</b>${e.currency !== g.baseCurrency ? `<small>${esc(money(g, e.amountBase))}</small>` : ''}</span>
    </button>`;
  }
  flush();
  if (!list.length)
    rows = `<div class="empty">${state.expenses.length ? 'Nessuna spesa con questi filtri.' : 'Nessuna spesa ancora.<br>Tocca + per aggiungerne una.'}</div>`;

  return `
    <div class="filterbar">
      <button class="chip-btn ${labels.length ? 'on' : ''}" data-action="open-filters">Filtri${labels.length ? ` (${labels.length})` : ''}</button>
      <span class="grow"></span>
      <button class="chip-btn" data-action="export-pdf" data-scope="filtered">PDF</button>
      <button class="chip-btn" data-action="export-csv">CSV</button>
    </div>
    ${labels.length ? `<div class="active-filters">${labels.map((l) => `<span class="tag">${esc(l)}</span>`).join('')}<button class="link-btn" data-action="reset-filters">Azzera</button></div>` : ''}
    <div class="totalbar"><span>${list.length} ${list.length === 1 ? 'spesa' : 'spese'}</span><b>${esc(money(g, total))}</b></div>
    <div class="list">${rows}</div>`;
}

// ----- Riepilogo -----

function donutSvg(list, total, g) {
  let acc = 0;
  const slices = list
    .map((c, i) => {
      const p = total > 0 ? (c.amount / total) * 100 : 0;
      const s = `<circle cx="21" cy="21" r="15.9155" fill="none" stroke="${COLORS[i % COLORS.length]}" stroke-width="6" stroke-dasharray="${p} ${100 - p}" stroke-dashoffset="${25 - acc}"/>`;
      acc += p;
      return s;
    })
    .join('');
  return `<svg class="donut" viewBox="0 0 42 42" role="img" aria-label="Spese per categoria">
    <circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--line)" stroke-width="6"/>${slices}</svg>`;
}

function summaryTab(g) {
  const calc = computeBalances(g, state.expenses, state.payments);
  const sets = settlements(calc.rows);
  const hasGroupExp = calc.groupTotal > 0 || state.payments.length > 0;

  let balance;
  if (!sets.length) balance = `<div class="bal-ok">${hasGroupExp ? 'Siete in pari ✅' : 'Nessuna spesa di gruppo ancora'}</div>`;
  else
    balance = sets
      .map(
        (s) => `<div class="bal-line"><b>${esc(nameOf(g, s.from))}</b> deve dare a <b>${esc(nameOf(g, s.to))}</b></div>
        <div class="bal-amt">${esc(money(g, s.amount))}</div>
        <button class="btn small" data-action="new-payment" data-from="${esc(s.from)}" data-to="${esc(s.to)}" data-amount="${s.amount}">Registra rimborso</button>`
      )
      .join('<hr>');

  const people = (g.memberUids || [])
    .map((u) => {
      const r = calc.rows[u];
      const cls = r.balance > 0.004 ? 'pos' : r.balance < -0.004 ? 'neg' : '';
      return `<div class="person">
        <div class="avatar">${esc(initial(nameOf(g, u)))}</div>
        <div class="grow"><b>${esc(nameOf(g, u))}</b><small>Gruppo ${esc(money(g, r.paidGroup))} · Personali ${esc(money(g, r.personal))}</small></div>
        <div class="amt"><b>${esc(money(g, r.totalPaid))}</b><small class="${cls}">Saldo ${r.balance > 0 ? '+' : ''}${esc(fmtNum(r.balance))}</small></div>
      </div>`;
    })
    .join('');

  const ct = categoryTotals(state.expenses, state.summaryType);
  const seg = (v, l) => `<button class="${state.summaryType === v ? 'on' : ''}" data-action="summary-type" data-v="${v}">${l}</button>`;
  const catRows = ct.list
    .map((c, i) => {
      const cat = catOf(g, c.categoryId);
      return `<div class="cat-row">
        <span class="dot" style="background:${COLORS[i % COLORS.length]}"></span>
        <span class="grow">${esc(cat.icon)} ${esc(cat.name)}<span class="bar"><i style="width:${c.pct.toFixed(1)}%;background:${COLORS[i % COLORS.length]}"></i></span></span>
        <span class="amt"><b>${esc(money(g, c.amount))}</b><small>${fmtNum(c.pct)}%</small></span>
      </div>`;
    })
    .join('');

  const pays = [...state.payments].sort((a, b) => (a.date < b.date ? 1 : -1));
  const payRows = pays.length
    ? `<div class="card"><h3>Rimborsi registrati</h3>${pays
        .map(
          (p) => `<button class="row-item" data-action="open-payment" data-id="${esc(p.id)}">
          <span class="ico">💶</span><span class="grow"><b>${esc(nameOf(g, p.from))} → ${esc(nameOf(g, p.to))}</b><small>${esc(fmtDate(p.date))}${p.note ? ' · ' + esc(p.note) : ''}</small></span>
          <span class="amt"><b>${esc(money(g, p.amount))}</b></span></button>`
        )
        .join('')}</div>`
    : '';

  return `
    ${isCover(g.cover) ? `<img class="cover" src="${esc(g.cover)}" alt="" />` : ''}
    <div class="card balance">${balance}</div>
    <div class="card"><h3>Chi ha speso quanto</h3>${people}
      <div class="kv"><span>Spese di gruppo<small class="muted block">Quota a testa ${esc(money(g, round2(calc.groupTotal / ((g.memberUids || []).length || 1))))}</small></span><b>${esc(money(g, calc.groupTotal))}</b></div>
      <div class="kv"><span>Spese personali</span><b>${esc(money(g, calc.personalTotal))}</b></div>
      <div class="kv tot"><span>Totale</span><b>${esc(money(g, calc.total))}</b></div>
    </div>
    <div class="card"><h3>Per categoria</h3>
      <div class="seg">${seg('all', 'Tutte')}${seg('group', 'Gruppo')}${seg('personal', 'Personali')}</div>
      ${ct.list.length ? `<div class="donut-wrap">${donutSvg(ct.list, ct.total, g)}<div class="donut-c"><small>Totale</small><b>${esc(fmtNum(ct.total))}</b><small>${esc(g.baseCurrency)}</small></div></div>${catRows}` : `<div class="empty small">Nessuna spesa in questa selezione.</div>`}
    </div>
    ${payRows}
    <div class="card"><h3>Esporta</h3>
      <div class="btn-row"><button class="btn" data-action="export-pdf" data-scope="full">PDF completo</button><button class="btn" data-action="export-csv-all">CSV</button></div>
    </div>`;
}

// ----- Impostazioni viaggio -----

function settingsTab(g) {
  const link = inviteLink(g.id);
  const members = (g.memberUids || []).map((u) => `<div class="person"><div class="avatar">${esc(initial(nameOf(g, u)))}</div><div class="grow"><b>${esc(nameOf(g, u))}</b>${u === state.user.uid ? '<small>Tu</small>' : ''}</div></div>`).join('');
  const cats = (g.categories || [])
    .map((c) => `<button class="row-item" data-action="edit-category" data-id="${esc(c.id)}"><span class="ico">${esc(c.icon)}</span><span class="grow"><b>${esc(c.name)}</b></span><span class="chev">›</span></button>`)
    .join('');
  const hasCover = isCover(g.cover);
  return `
    <div class="card"><h3>Immagine del viaggio</h3>
      ${hasCover ? `<img class="cover" src="${esc(g.cover)}" alt="" />` : `<p class="muted small">Scegli una foto dalla galleria: compare in cima al Riepilogo e nell'elenco dei viaggi.</p>`}
      <div class="btn-row"><button class="btn" data-action="pick-cover">${hasCover ? 'Cambia foto' : 'Scegli foto'}</button>${hasCover ? `<button class="btn danger" data-action="remove-cover">Rimuovi</button>` : ''}</div>
    </div>
    <div class="card"><h3>Partecipanti</h3>${members}
      ${(g.memberUids || []).length < 2 ? `<p class="muted small">Invia questo link all'altra persona (deve accedere con il suo account Google autorizzato):</p>
      <div class="invite">${esc(link)}</div>
      <div class="btn-row"><button class="btn" data-action="copy-invite">Copia link</button><button class="btn primary" data-action="share-invite">Condividi</button></div>`
        : `<p class="muted small">Il viaggio ha già tutti i partecipanti.</p>`}
    </div>
    <div class="card"><h3>Il tuo nome nel viaggio</h3>
      <div class="row"><input id="my-name" value="${esc(nameOf(g, state.user.uid))}" maxlength="30" /><button class="btn" data-action="save-my-name">Salva</button></div>
    </div>
    <div class="card"><h3>Categorie</h3>${cats}<button class="btn link" data-action="new-category">+ Aggiungi categoria</button></div>
    <div class="card"><h3>Valuta base</h3><p class="muted small">${esc(g.baseCurrency)}: tutti i totali sono espressi in questa valuta. Non si può cambiare dopo la creazione del viaggio.</p></div>
    <div class="card danger-zone"><button class="btn danger" data-action="delete-group">Elimina viaggio</button></div>`;
}

// ---------- Azioni ----------

const actions = {
  async login() {
    state.loginError = '';
    try {
      await B.signIn();
    } catch (e) {
      state.loginError = 'Accesso non riuscito: ' + (e.code || e.message);
      render();
    }
  },
  logout() {
    if (confirm('Uscire dall\'account?')) B.signOut();
  },
  account() {
    openSheet(`<div class="sheet-head"><h2>Account</h2><button class="icon-btn" data-action="close-sheet">✕</button></div>
      <p><b>${esc(state.user.name)}</b><br><span class="muted">${esc(state.user.email || '')}</span></p>
      <button class="btn danger" data-action="logout-now">Esci</button>`);
  },
  'logout-now'() {
    closeSheet(() => B.signOut());
  },
  'close-sheet'() {
    closeSheet();
  },
  'new-group'() {
    openSheet(`<div class="sheet-head"><h2>Nuovo viaggio</h2><button class="icon-btn" data-action="close-sheet">✕</button></div>
      <label>Nome del viaggio</label><input id="ng-name" placeholder="Es. Varsavia dicembre 2026" maxlength="60" />
      <label>Valuta base (per i totali)</label><select id="ng-cur">${currencyOptions('EUR')}</select>
      <button class="btn primary big" id="ng-btn" data-action="create-group">Crea viaggio</button>`);
    setTimeout(() => $('ng-name') && $('ng-name').focus(), 50);
  },
  async 'create-group'(el) {
    const name = $('ng-name').value.trim();
    if (!name) return toast('Inserisci il nome del viaggio');
    const u = state.user;
    const { id, done } = B.createGroup({
      name,
      baseCurrency: $('ng-cur').value,
      memberUids: [u.uid],
      members: { [u.uid]: { name: String(u.name || 'Io').split(' ')[0] } },
      categories: DEFAULT_CATEGORIES,
      createdBy: u.uid,
      createdAt: Date.now(),
    });
    state.joining = id;
    el.disabled = true;
    el.textContent = 'Creo il viaggio…';
    // Si apre il viaggio solo dopo la conferma del server (massimo 8 secondi: offline si procede comunque)
    try {
      await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 8000))]);
    } catch (e) {
      state.joining = null;
      el.disabled = false;
      el.textContent = 'Crea viaggio';
      return toast('Creazione non riuscita: ' + (e.code || e.message), 5000);
    }
    closeSheet(() => (location.hash = `#/g/${id}/spese`));
  },
  'enter-invite'() {
    openSheet(`<div class="sheet-head"><h2>Entra con un invito</h2><button class="icon-btn" data-action="close-sheet">✕</button></div>
      <p class="muted small">Incolla il link di invito che hai ricevuto.</p>
      <input id="inv-text" placeholder="https://…/#/join/…" />
      <button class="btn primary big" data-action="go-invite">Continua</button>`);
  },
  'go-invite'() {
    const t = $('inv-text').value.trim();
    const m = t.match(/join\/([A-Za-z0-9]+)/) || t.match(/^([A-Za-z0-9]{15,})$/);
    if (!m) return toast('Link di invito non valido');
    closeSheet(() => (location.hash = `#/join/${m[1]}`));
  },
  async join(el) {
    const gid = el.dataset.gid;
    el.disabled = true;
    try {
      state.joining = gid;
      await B.joinGroup(gid, state.user);
      location.hash = `#/g/${gid}/spese`;
    } catch (e) {
      state.joining = null;
      el.disabled = false;
      toast('Impossibile unirsi: ' + (e.code || e.message));
    }
  },
  'new-expense'() {
    openExpenseSheet(null);
  },
  'open-expense'(el) {
    openExpenseSheet(el.dataset.id);
  },
  'open-filters'() {
    openFiltersSheet();
  },
  'reset-filters'() {
    state.filters = { from: '', to: '', cat: '', paidBy: '', type: '' };
    render();
  },
  'apply-filters'() {
    state.filters = {
      from: $('flt-from').value,
      to: $('flt-to').value,
      cat: $('flt-cat').value,
      paidBy: $('flt-paid').value,
      type: $('flt-type').value,
    };
    closeSheet(render);
  },
  'clear-filters'() {
    state.filters = { from: '', to: '', cat: '', paidBy: '', type: '' };
    closeSheet(render);
  },
  'summary-type'(el) {
    state.summaryType = el.dataset.v;
    render();
  },
  async 'export-pdf'(el) {
    const g = currentGroup();
    const full = el.dataset.scope === 'full' || filterLabels(g).length === 0;
    toast('Creo il PDF…');
    try {
      await exportPdf({
        group: g,
        expenses: full ? sortExpenses(state.expenses) : filteredExpenses(),
        allExpenses: state.expenses,
        payments: state.payments,
        full,
        filterNote: filterLabels(g).join(', '),
      });
    } catch (e) {
      console.error(e);
      toast('Errore nella creazione del PDF: ' + (e && e.message ? e.message : e), 6000);
    }
  },
  'export-csv'() {
    exportCsv(currentGroup(), filteredExpenses());
  },
  'export-csv-all'() {
    exportCsv(currentGroup(), state.expenses);
  },
  'new-payment'(el) {
    openPaymentSheet(null, { from: el.dataset.from, to: el.dataset.to, amount: el.dataset.amount });
  },
  'open-payment'(el) {
    openPaymentSheet(el.dataset.id);
  },
  async 'copy-invite'() {
    const link = inviteLink(state.gid);
    try {
      await navigator.clipboard.writeText(link);
      toast('Link copiato');
    } catch (e) {
      toast('Copia non riuscita: seleziona il link a mano');
    }
  },
  async 'share-invite'() {
    const g = currentGroup();
    const link = inviteLink(g.id);
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Spese di viaggio', text: `Unisciti al viaggio «${g.name}»`, url: link });
      } catch (e) {
        /* annullato */
      }
    } else actions['copy-invite']();
  },
  'save-my-name'() {
    const v = $('my-name').value.trim();
    if (!v) return toast('Inserisci un nome');
    B.updateGroup(state.gid, { [`members.${state.user.uid}.name`]: v }).catch(() => toast('Salvataggio non riuscito'));
    toast('Nome salvato');
  },
  'pick-cover'() {
    const inp = $('cover-input');
    if (inp) inp.click();
  },
  'remove-cover'() {
    if (!confirm('Rimuovere l\'immagine del viaggio?')) return;
    B.updateGroup(state.gid, { cover: '' }).catch(() => toast('Salvataggio non riuscito'));
    toast('Immagine rimossa');
  },
  'new-category'() {
    openCategorySheet(null);
  },
  'edit-category'(el) {
    openCategorySheet(el.dataset.id);
  },
  async 'delete-group'() {
    const g = currentGroup();
    if (!confirm(`Eliminare definitivamente il viaggio «${g.name}» con tutte le sue spese? L'operazione non si può annullare.`)) return;
    toast('Elimino il viaggio…');
    const gid = g.id;
    unsubscribeGroupData();
    state.gid = null;
    try {
      await B.deleteGroup(gid);
      location.hash = '#/';
    } catch (e) {
      toast('Eliminazione non riuscita: ' + (e.code || e.message));
      onRoute();
    }
  },
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) fn(el, ev);
});

// Scelta della foto del viaggio: il campo file e' nella scheda Viaggio
document.addEventListener('change', async (ev) => {
  if (!ev.target || ev.target.id !== 'cover-input') return;
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file || !state.gid) return;
  try {
    toast('Preparo l\'immagine…');
    const cover = await fileToCover(file);
    B.updateGroup(state.gid, { cover }).catch(() => toast('Salvataggio non riuscito'));
    toast('Immagine salvata');
  } catch (e) {
    toast('Immagine non valida: ' + (e.message || e), 4000);
  }
});

// Scelta della foto dello scontrino: il campo file e' fuori da #app (come quello della copertina)
let receiptHandler = null;
document.addEventListener('change', (ev) => {
  if (!ev.target || ev.target.id !== 'receipt-input') return;
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  const h = receiptHandler;
  receiptHandler = null;
  if (file && h) h(file);
});

// ---------- Form: spesa ----------

function openExpenseSheet(id) {
  const g = currentGroup();
  const ex = id ? state.expenses.find((x) => x.id === id) : null;
  if (id && !ex) return;
  const last = lastUsed(g.id);
  const e = ex || {
    type: 'group',
    date: todayISO(),
    currency: last.currency || g.baseCurrency,
    categoryId: last.cat && g.categories.some((c) => c.id === last.cat) ? last.cat : g.categories[0]?.id,
    paidBy: state.user.uid,
    amount: '',
    description: '',
    rate: 1,
  };
  const n = (g.memberUids || []).length || 1;
  const catOpts = g.categories.map((c) => `<option value="${esc(c.id)}"${c.id === e.categoryId ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('') +
    (g.categories.some((c) => c.id === e.categoryId) ? '' : `<option value="${esc(e.categoryId)}" selected>Categoria eliminata</option>`);
  const paidOpts = (g.memberUids || []).map((u) => `<option value="${esc(u)}"${u === e.paidBy ? ' selected' : ''}>${esc(nameOf(g, u))}</option>`).join('');

  openSheet(`
    <div class="sheet-head"><h2>${ex ? 'Modifica spesa' : 'Nuova spesa'}</h2><button class="icon-btn" data-action="close-sheet">✕</button></div>
    ${ex ? '' : `<button class="btn scan" id="f-scan" type="button">📷 Leggi da scontrino</button>`}
    <div class="seg" id="f-type"><button data-v="group">Di gruppo</button><button data-v="personal">Personale</button></div>
    <label>Importo</label>
    <div class="row"><input id="f-amount" inputmode="decimal" placeholder="0,00" value="${ex ? esc(String(e.amount).replace('.', ',')) : ''}" autocomplete="off" />
      <select id="f-cur">${currencyOptions(e.currency, true)}</select></div>
    <div class="scan-box" id="f-scanbox" hidden><div class="scan-msg small" id="f-scanmsg"></div><div class="chips" id="f-chips"></div></div>
    <div id="f-ratebox" class="ratebox" hidden>
      <div class="row"><span class="muted">1 <b id="f-rate-from"></b> =</span><input id="f-rate" inputmode="decimal" /><b>${esc(g.baseCurrency)}</b></div>
      <div class="muted small" id="f-rate-status"></div>
      <div class="preview" id="f-preview"></div>
    </div>
    <label>Descrizione</label><input id="f-desc" placeholder="Es. Cena in centro" maxlength="80" value="${esc(e.description)}" />
    <label>Categoria</label><select id="f-cat">${catOpts}</select>
    <label>Data</label><input id="f-date" type="date" value="${esc(e.date)}" />
    <label id="f-paid-label">Pagato da</label><select id="f-paid">${paidOpts}</select>
    <p class="muted small" id="f-hint"></p>
    <button class="btn primary big" id="f-save">Salva</button>
    ${ex ? `<button class="btn danger" id="f-del">Elimina spesa</button>` : ''}`);

  const f = (x) => $('f-' + x);
  let type = e.type || 'group';
  let rateToken = 0;
  let rateBusy = false;
  let rateManual = !!ex;

  const setType = (t) => {
    type = t;
    f('type').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === t));
    f('paid-label').textContent = t === 'group' ? 'Pagato da' : 'Di chi è la spesa';
    f('hint').textContent =
      t === 'group'
        ? `La spesa viene divisa in parti uguali tra ${n} ${n === 1 ? 'persona' : 'persone'} e entra nel saldo.`
        : 'Spesa personale: non entra nel saldo tra voi, conta solo nel totale di chi l\'ha sostenuta.';
  };
  const updatePreview = () => {
    const cur = f('cur').value;
    if (cur === g.baseCurrency) return;
    const a = parseAmount(f('amount').value);
    const r = parseAmount(f('rate').value);
    f('preview').textContent = a > 0 && r > 0 ? `= ${fmtMoney(round2(a * r), g.baseCurrency)}` : '';
  };
  const refreshRate = async () => {
    const cur = f('cur').value;
    const box = f('ratebox');
    if (cur === g.baseCurrency) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    f('rate-from').textContent = cur;
    if (rateManual) {
      f('rate-status').textContent = ex && ex.currency === cur ? 'Cambio salvato con la spesa (modificabile).' : 'Cambio inserito a mano.';
      updatePreview();
      return;
    }
    const my = ++rateToken;
    rateBusy = true;
    f('rate-status').textContent = 'Recupero il cambio…';
    const r = await getRate(cur, g.baseCurrency, f('date').value);
    if (my !== rateToken) return;
    rateBusy = false;
    if (r) {
      f('rate').value = String(r.rate).replace('.', ',');
      f('rate-status').textContent = `Cambio BCE del ${fmtDate(r.date)} (modificabile).`;
    } else {
      f('rate-status').textContent = 'Cambio non disponibile (sei offline?): inseriscilo a mano.';
    }
    updatePreview();
  };

  f('type').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setType(b.dataset.v)));
  f('amount').addEventListener('input', updatePreview);
  f('rate').addEventListener('input', () => {
    rateManual = true;
    f('rate-status').textContent = 'Cambio inserito a mano.';
    updatePreview();
  });
  const onCurDate = () => {
    rateManual = false;
    refreshRate();
  };
  f('cur').addEventListener('change', onCurDate);
  f('date').addEventListener('change', onCurDate);

  // Lettura dello scontrino: la foto viene letta sul telefono, precompila il modulo e poi viene scartata
  if (!ex) {
    const setAmount = (v) => {
      f('amount').value = String(round2(v).toFixed(2)).replace('.', ',');
      f('amount').dispatchEvent(new Event('input'));
    };
    const showChips = (vals, current) => {
      const others = vals.filter((v) => current == null || Math.abs(v - current) > 0.004);
      f('chips').innerHTML = others.length
        ? `<span class="muted small">Altri importi trovati:</span>` +
          others.map((v) => `<button type="button" class="chip-btn" data-v="${v}">${esc(fmtNum(v))}</button>`).join('')
        : '';
      f('chips').querySelectorAll('button').forEach((b) =>
        b.addEventListener('click', () => {
          setAmount(Number(b.dataset.v));
          f('chips').innerHTML = '';
          f('scanmsg').textContent = 'Importo scelto dallo scontrino: controlla gli altri campi prima di salvare.';
        })
      );
    };
    const onReceipt = async (file) => {
      const sc = f('scan');
      if (!sc) return; // la scheda e' stata chiusa
      sc.disabled = true;
      f('scanbox').hidden = false;
      f('chips').innerHTML = '';
      f('scanmsg').textContent = 'Preparo la foto…';
      try {
        const r = await readReceipt(file, (msg, p) => {
          if (f('scanmsg')) f('scanmsg').textContent = msg + (msg.startsWith('Leggo') && p > 0 ? ` ${Math.round(p * 100)}%` : '');
        });
        if (!f('scan')) return;
        const parts = [];
        if (r.amount != null) {
          setAmount(r.amount);
          parts.push(`importo ${fmtNum(r.amount)}`);
        }
        if (r.currency && f('cur').querySelector(`option[value="${r.currency}"]`)) {
          f('cur').value = r.currency;
          parts.push(`valuta ${r.currency}`);
        }
        if (r.date) {
          f('date').value = r.date;
          parts.push(`data ${fmtDate(r.date)}`);
        }
        if (r.currency || r.date) f('date').dispatchEvent(new Event('change')); // aggiorna il cambio
        if (r.merchant && !f('desc').value.trim()) {
          f('desc').value = r.merchant;
          parts.push(`locale «${r.merchant}»`);
        }
        let msg = parts.length ? `Letto dallo scontrino: ${parts.join(', ')}. Controlla tutto prima di salvare.` : 'Non sono riuscito a leggere lo scontrino: inserisci i dati a mano.';
        if (parts.length) {
          if (r.amount == null) msg += ' Importo non chiaro: tocca quello giusto qui sotto o scrivilo.';
          if (!r.date) msg += ' Data non letta: ho lasciato quella indicata.';
        }
        f('scanmsg').textContent = msg;
        showChips(r.candidates || [], r.amount);
        if (r.amount == null) f('amount').focus();
      } catch (err) {
        if (f('scanmsg')) f('scanmsg').textContent = 'Lettura non riuscita: ' + (err && err.message ? err.message : err) + '. Inserisci i dati a mano.';
      } finally {
        if (f('scan')) f('scan').disabled = false;
      }
    };
    f('scan').addEventListener('click', () => {
      receiptHandler = onReceipt;
      const inp = $('receipt-input');
      if (inp) inp.click();
    });
  }

  f('save').addEventListener('click', () => {
    const amount = parseAmount(f('amount').value);
    if (!(amount > 0)) return toast('Inserisci un importo valido');
    const date = f('date').value;
    if (!date) return toast('Inserisci la data');
    const cur = f('cur').value;
    let rate = 1;
    if (cur !== g.baseCurrency) {
      if (rateBusy) return toast('Attendi il recupero del cambio');
      rate = parseAmount(f('rate').value);
      if (!(rate > 0)) return toast('Inserisci il cambio');
    }
    const data = {
      description: f('desc').value.trim(),
      amount: round2(amount),
      currency: cur,
      rate: round6(rate),
      amountBase: round2(amount * rate),
      date,
      categoryId: f('cat').value,
      paidBy: f('paid').value,
      type,
      createdBy: ex ? ex.createdBy : state.user.uid,
      createdAt: ex ? ex.createdAt : Date.now(),
      updatedAt: Date.now(),
    };
    if (ex) B.saveExpense(g.id, ex.id, data);
    else B.addExpense(g.id, data);
    setLastUsed(g.id, { currency: cur, cat: data.categoryId });
    closeSheet(() => toast(ex ? 'Spesa aggiornata' : 'Spesa aggiunta'));
  });
  if (ex)
    f('del').addEventListener('click', () => {
      if (!confirm('Eliminare questa spesa?')) return;
      B.removeExpense(g.id, ex.id);
      closeSheet(() => toast('Spesa eliminata'));
    });

  setType(type);
  if (ex && ex.currency !== g.baseCurrency) f('rate').value = String(ex.rate).replace('.', ',');
  refreshRate();
  if (!ex) setTimeout(() => f('amount').focus(), 60);
}

// ---------- Form: filtri ----------

function openFiltersSheet() {
  const g = currentGroup();
  const f = state.filters;
  const catOpts = `<option value="">Tutte</option>` + g.categories.map((c) => `<option value="${esc(c.id)}"${f.cat === c.id ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('');
  const paidOpts = `<option value="">Tutti</option>` + (g.memberUids || []).map((u) => `<option value="${esc(u)}"${f.paidBy === u ? ' selected' : ''}>${esc(nameOf(g, u))}</option>`).join('');
  const sel = (v, cur, l) => `<option value="${v}"${cur === v ? ' selected' : ''}>${l}</option>`;
  openSheet(`
    <div class="sheet-head"><h2>Filtri</h2><button class="icon-btn" data-action="close-sheet">✕</button></div>
    <div class="row two"><div><label>Dal</label><input id="flt-from" type="date" value="${esc(f.from)}" /></div><div><label>Al</label><input id="flt-to" type="date" value="${esc(f.to)}" /></div></div>
    <label>Categoria</label><select id="flt-cat">${catOpts}</select>
    <label>Chi ha sostenuto la spesa</label><select id="flt-paid">${paidOpts}</select>
    <label>Tipo</label><select id="flt-type">${sel('', f.type, 'Tutte')}${sel('group', f.type, 'Solo di gruppo')}${sel('personal', f.type, 'Solo personali')}</select>
    <button class="btn primary big" data-action="apply-filters">Applica</button>
    <button class="btn" data-action="clear-filters">Azzera filtri</button>`);
}

// ---------- Form: rimborso ----------

function openPaymentSheet(id, pre) {
  const g = currentGroup();
  const p = id ? state.payments.find((x) => x.id === id) : null;
  if (id && !p) return;
  const uids = g.memberUids || [];
  const other = (u) => uids.find((x) => x !== u) || u;
  const from = p ? p.from : pre?.from || state.user.uid;
  const to = p ? p.to : pre?.to || other(from);
  const amount = p ? p.amount : pre?.amount || '';
  const opts = (sel) => uids.map((u) => `<option value="${esc(u)}"${u === sel ? ' selected' : ''}>${esc(nameOf(g, u))}</option>`).join('');
  openSheet(`
    <div class="sheet-head"><h2>${p ? 'Modifica rimborso' : 'Registra rimborso'}</h2><button class="icon-btn" data-action="close-sheet">✕</button></div>
    <label>Chi paga</label><select id="p-from">${opts(from)}</select>
    <label>A chi</label><select id="p-to">${opts(to)}</select>
    <label>Importo (${esc(g.baseCurrency)})</label><input id="p-amount" inputmode="decimal" value="${esc(String(amount).replace('.', ','))}" placeholder="0,00" />
    <label>Data</label><input id="p-date" type="date" value="${esc(p ? p.date : todayISO())}" />
    <label>Nota (facoltativa)</label><input id="p-note" maxlength="80" value="${esc(p ? p.note || '' : '')}" placeholder="Es. contanti, bonifico" />
    <button class="btn primary big" id="p-save">Salva</button>
    ${p ? `<button class="btn danger" id="p-del">Elimina rimborso</button>` : ''}`);
  if (uids.length === 2) $('p-from').addEventListener('change', () => ($('p-to').value = other($('p-from').value)));
  $('p-save').addEventListener('click', () => {
    const a = parseAmount($('p-amount').value);
    if (!(a > 0)) return toast('Inserisci un importo valido');
    if ($('p-from').value === $('p-to').value) return toast('Chi paga e chi riceve devono essere diversi');
    const data = {
      from: $('p-from').value,
      to: $('p-to').value,
      amount: round2(a),
      date: $('p-date').value || todayISO(),
      note: $('p-note').value.trim(),
      createdBy: p ? p.createdBy : state.user.uid,
      createdAt: p ? p.createdAt : Date.now(),
    };
    if (p) B.savePayment(g.id, p.id, data);
    else B.addPayment(g.id, data);
    closeSheet(() => toast('Rimborso salvato'));
  });
  if (p)
    $('p-del').addEventListener('click', () => {
      if (!confirm('Eliminare questo rimborso?')) return;
      B.removePayment(g.id, p.id);
      closeSheet();
    });
}

// ---------- Form: categoria ----------

function openCategorySheet(id) {
  const g = currentGroup();
  const cats = g.categories || [];
  const c = id ? cats.find((x) => x.id === id) : null;
  const used = c ? state.expenses.filter((e) => e.categoryId === c.id).length : 0;
  openSheet(`
    <div class="sheet-head"><h2>${c ? 'Modifica categoria' : 'Nuova categoria'}</h2><button class="icon-btn" data-action="close-sheet">✕</button></div>
    <label>Nome</label><input id="c-name" maxlength="30" value="${esc(c ? c.name : '')}" placeholder="Es. Taxi" />
    <label>Emoji</label><input id="c-icon" maxlength="8" value="${esc(c ? c.icon : '🏷️')}" />
    <button class="btn primary big" id="c-save">Salva</button>
    ${c ? `<button class="btn danger" id="c-del">Elimina categoria</button>` : ''}`);
  $('c-save').addEventListener('click', () => {
    const name = $('c-name').value.trim();
    if (!name) return toast('Inserisci il nome');
    const icon = firstGrapheme($('c-icon').value);
    const next = c
      ? cats.map((x) => (x.id === c.id ? { ...x, name, icon } : x))
      : [...cats, { id: 'c' + Date.now().toString(36), name, icon }];
    B.updateGroup(g.id, { categories: next }).catch(() => toast('Salvataggio non riuscito'));
    closeSheet(() => toast('Categoria salvata'));
  });
  if (c)
    $('c-del').addEventListener('click', () => {
      if (used) return toast(`Categoria usata da ${used} ${used === 1 ? 'spesa' : 'spese'}: spostale prima in un'altra categoria`);
      if (cats.length <= 1) return toast('Serve almeno una categoria');
      if (!confirm('Eliminare questa categoria?')) return;
      B.updateGroup(g.id, { categories: cats.filter((x) => x.id !== c.id) }).catch(() => toast('Eliminazione non riuscita'));
      closeSheet();
    });
}

// ---------- Avvio ----------

window.addEventListener('hashchange', onRoute);
window.addEventListener('online', () => {
  state.online = true;
  render();
});
window.addEventListener('offline', () => {
  state.online = false;
  render();
});

function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  if (!B.isConfigured()) {
    state.auth = 'setup';
    return render();
  }
  render();
  B.onUser((user) => {
    state.user = user;
    if (!user) {
      unsubs.groups && unsubs.groups();
      unsubscribeGroupData();
      state.groups = null;
      state.gid = null;
      state.auth = 'out';
      return render();
    }
    state.auth = 'in';
    subscribeGroups(user.uid);
    onRoute();
  });
}

start();
