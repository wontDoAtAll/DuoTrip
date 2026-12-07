// Logica di calcolo: saldi, rimborsi suggeriti, totali per categoria.
// Tutti gli importi sono espressi nella valuta base del gruppo (amountBase).
import { round2 } from './util.js';

/**
 * Calcola per ogni membro: spese di gruppo pagate, spese personali, quota di gruppo e saldo.
 * Le spese di gruppo sono divise in parti uguali tra tutti i membri (50/50 con due persone).
 * saldo > 0: deve ricevere; saldo < 0: deve dare.
 * Un rimborso registrato (from -> to) sposta il saldo: from sale, to scende.
 */
export function computeBalances(group, expenses, payments) {
  const uids = group.memberUids || [];
  const n = uids.length || 1;
  const rows = {};
  uids.forEach((u) => {
    rows[u] = { uid: u, paidGroup: 0, personal: 0, share: 0, sent: 0, received: 0, totalPaid: 0, balance: 0 };
  });
  let groupTotal = 0;
  let personalTotal = 0;
  for (const e of expenses) {
    const a = Number(e.amountBase) || 0;
    if (e.type === 'personal') {
      personalTotal += a;
      if (rows[e.paidBy]) rows[e.paidBy].personal += a;
    } else {
      groupTotal += a;
      if (rows[e.paidBy]) rows[e.paidBy].paidGroup += a;
    }
  }
  for (const p of payments) {
    const a = Number(p.amount) || 0;
    if (rows[p.from]) rows[p.from].sent += a;
    if (rows[p.to]) rows[p.to].received += a;
  }
  const share = groupTotal / n;
  uids.forEach((u) => {
    const r = rows[u];
    r.share = share;
    r.totalPaid = r.paidGroup + r.personal;
    r.balance = r.paidGroup - share + r.sent - r.received;
  });
  const out = {};
  uids.forEach((u) => {
    const r = rows[u];
    out[u] = {
      uid: u,
      paidGroup: round2(r.paidGroup),
      personal: round2(r.personal),
      totalPaid: round2(r.totalPaid),
      share: round2(r.share),
      balance: round2(r.balance),
    };
  });
  // Dopo l'arrotondamento i saldi devono sommare a zero (centesimi dispari): il residuo va a chi ha il saldo piu' alto in valore assoluto
  if (uids.length) {
    const residual = round2(-uids.reduce((t, u) => t + out[u].balance, 0));
    if (residual !== 0) {
      const top = uids.reduce((m, u) => (Math.abs(out[u].balance) > Math.abs(out[m].balance) ? u : m), uids[0]);
      out[top].balance = round2(out[top].balance + residual);
    }
  }
  return { rows: out, groupTotal: round2(groupTotal), personalTotal: round2(personalTotal), total: round2(groupTotal + personalTotal) };
}

/** Lista minima di pagamenti per azzerare i saldi (con due persone e' un solo pagamento). */
export function settlements(balances) {
  const debtors = [];
  const creditors = [];
  Object.values(balances).forEach((b) => {
    if (b.balance < -0.004) debtors.push({ uid: b.uid, amt: -b.balance });
    else if (b.balance > 0.004) creditors.push({ uid: b.uid, amt: b.balance });
  });
  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);
  const res = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const x = Math.min(debtors[i].amt, creditors[j].amt);
    if (x > 0.004) res.push({ from: debtors[i].uid, to: creditors[j].uid, amount: round2(x) });
    debtors[i].amt -= x;
    creditors[j].amt -= x;
    if (debtors[i].amt < 0.005) i++;
    if (creditors[j].amt < 0.005) j++;
  }
  return res;
}

/** Totali per categoria, ordinati dal piu' alto. type: 'all' | 'group' | 'personal' */
export function categoryTotals(expenses, type = 'all') {
  const map = new Map();
  let total = 0;
  for (const e of expenses) {
    if (type !== 'all' && (e.type || 'group') !== type) continue;
    const a = Number(e.amountBase) || 0;
    map.set(e.categoryId, (map.get(e.categoryId) || 0) + a);
    total += a;
  }
  const list = [...map.entries()]
    .map(([categoryId, amount]) => ({ categoryId, amount: round2(amount), pct: total > 0 ? (amount / total) * 100 : 0 }))
    .sort((a, b) => b.amount - a.amount);
  return { list, total: round2(total) };
}

export function sortExpenses(list) {
  return [...list].sort((a, b) => (a.date === b.date ? (b.createdAt || 0) - (a.createdAt || 0) : a.date < b.date ? 1 : -1));
}
