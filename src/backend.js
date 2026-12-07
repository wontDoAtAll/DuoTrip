// Livello di accesso a Firebase (Auth + Firestore). L'interfaccia non usa Firebase direttamente:
// tutto passa da qui, cosi' e' semplice sostituire il backend (vedi test/mock-backend.js).
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  signOut as fbSignOut,
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  query,
  where,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  writeBatch,
  arrayUnion,
} from 'firebase/firestore';

let app;
let auth;
let db;

export function isConfigured() {
  const c = window.FIREBASE_CONFIG;
  return !!(c && c.apiKey && c.projectId && !/INSERISCI|YOUR_|TODO/i.test(c.apiKey + c.projectId));
}

function init() {
  if (app) return;
  app = initializeApp(window.FIREBASE_CONFIG);
  auth = getAuth(app);
  // Cache locale persistente: l'app funziona anche senza rete e sincronizza al ritorno della connessione
  // experimentalAutoDetectLongPolling: su alcune reti mobili/Wi-Fi il canale in tempo reale resta bloccato;
  // in quel caso Firestore passa da solo alla modalita' compatibile (long polling).
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    experimentalAutoDetectLongPolling: true,
  });
}

const withId = (d) => ({ id: d.id, ...d.data() });
const meta = (snap) => ({ pending: snap.metadata.hasPendingWrites, fromCache: snap.metadata.fromCache });

// ---------- Autenticazione ----------

export function onUser(cb) {
  init();
  getRedirectResult(auth).catch((e) => console.warn('Redirect login', e));
  return onAuthStateChanged(auth, (u) => {
    cb(u ? { uid: u.uid, name: u.displayName || u.email || 'Utente', email: u.email, photo: u.photoURL } : null);
  });
}

export async function signIn() {
  init();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, provider);
    } else if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
      throw e;
    }
  }
}

export const signOut = () => fbSignOut(auth);

// ---------- Gruppi ----------

export function watchGroups(uid, cb, onErr) {
  const q = query(collection(db, 'groups'), where('memberUids', 'array-contains', uid));
  return onSnapshot(q, (snap) => cb(snap.docs.map(withId), meta(snap)), onErr);
}

// Restituisce { id, done }: done si risolve quando il server ha confermato la creazione
// (si rifiuta se le regole la negano). Offline resta in attesa e parte al ritorno della rete.
export function createGroup(data) {
  const ref = doc(collection(db, 'groups'));
  const done = setDoc(ref, data);
  done.catch((e) => console.error('createGroup', e));
  return { id: ref.id, done };
}

export const updateGroup = (gid, patch) => updateDoc(doc(db, 'groups', gid), patch);

export async function getGroupPreview(gid) {
  const snap = await getDoc(doc(db, 'groups', gid));
  return snap.exists() ? withId(snap) : null;
}

export async function joinGroup(gid, user) {
  await updateDoc(doc(db, 'groups', gid), {
    memberUids: arrayUnion(user.uid),
    [`members.${user.uid}`]: { name: String(user.name || 'Utente').split(' ')[0] },
  });
}

export async function deleteGroup(gid) {
  for (const sub of ['expenses', 'payments']) {
    const snap = await getDocs(collection(db, 'groups', gid, sub));
    let batch = writeBatch(db);
    let n = 0;
    for (const d of snap.docs) {
      batch.delete(d.ref);
      if (++n % 400 === 0) {
        await batch.commit();
        batch = writeBatch(db);
      }
    }
    await batch.commit();
  }
  await deleteDoc(doc(db, 'groups', gid));
}

// ---------- Spese e rimborsi ----------

function watchSub(gid, sub, cb, onErr) {
  return onSnapshot(collection(db, 'groups', gid, sub), (snap) => cb(snap.docs.map(withId), meta(snap)), onErr);
}
export const watchExpenses = (gid, cb, onErr) => watchSub(gid, 'expenses', cb, onErr);
export const watchPayments = (gid, cb, onErr) => watchSub(gid, 'payments', cb, onErr);

// Le scritture non vengono attese: offline restano in coda e partono appena torna la rete.
function addSub(gid, sub, data) {
  const ref = doc(collection(db, 'groups', gid, sub));
  setDoc(ref, data).catch((e) => console.error('add ' + sub, e));
  return ref.id;
}
function setSub(gid, sub, id, data) {
  setDoc(doc(db, 'groups', gid, sub, id), data).catch((e) => console.error('set ' + sub, e));
}
function delSub(gid, sub, id) {
  deleteDoc(doc(db, 'groups', gid, sub, id)).catch((e) => console.error('del ' + sub, e));
}

export const addExpense = (gid, data) => addSub(gid, 'expenses', data);
export const saveExpense = (gid, id, data) => setSub(gid, 'expenses', id, data);
export const removeExpense = (gid, id) => delSub(gid, 'expenses', id);
export const addPayment = (gid, data) => addSub(gid, 'payments', data);
export const savePayment = (gid, id, data) => setSub(gid, 'payments', id, data);
export const removePayment = (gid, id) => delSub(gid, 'payments', id);
