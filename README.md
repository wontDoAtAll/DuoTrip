# Spese di viaggio

Webapp (PWA) in italiano per tenere i conti di un viaggio in due, in stile Splid.
Funziona su Android 14 e successivi, si installa dalla schermata Home e funziona anche offline
(le spese inserite senza rete si sincronizzano appena torna la connessione).

## Cosa fa

- Gruppi/viaggi illimitati, ognuno con la sua valuta base per i totali.
- Spese con data, categoria, valuta, importo e chi ha pagato; modifica ed eliminazione.
- Spesa **di gruppo** (divisa 50/50 tra i due) oppure **personale** (non entra nel saldo).
- Cambio automatico (tassi BCE del giorno della spesa, tramite Frankfurter), modificabile a mano.
- Riepilogo: quanto ha speso ciascuno, chi deve dare quanto all'altro, registrazione dei rimborsi.
- Riepilogo per categoria con grafico, filtrabile per spese di gruppo o personali.
- Elenco spese raggruppato per giorno, con filtri per data, categoria, chi ha pagato e tipo.
- Export PDF (completo o filtrato) ed export CSV.
- Immagine del viaggio scelta dalla galleria (banner nel Riepilogo e miniatura nell'elenco dei viaggi).
- **Lettura dello scontrino**: dal modulo di nuova spesa il pulsante "Leggi da scontrino" fotografa o sceglie uno scontrino,
  lo legge sul telefono (OCR, senza servizi esterni) e precompila importo, valuta, data e locale. La foto non viene salvata.
- Categorie personalizzabili (nome ed emoji), tema chiaro/scuro automatico.
- Accesso con Google, limitato ai due account autorizzati dalle regole Firestore.

## Installazione (una sola volta)

### 1. Progetto Firebase (gratuito, piano Spark)

1. Vai su https://console.firebase.google.com e crea un progetto (Google Analytics non serve).
2. **Authentication** > Inizia > Metodo di accesso > **Google** > Abilita.
3. **Firestore Database** > Crea database > scegli una regione europea (per esempio `eur3` o `europe-west`)
   e la modalità produzione.
4. **Impostazioni progetto** (icona ingranaggio) > Le tue app > icona Web `</>` > registra l'app
   (senza Firebase Hosting). Copia l'oggetto `firebaseConfig`.
5. Apri **`firebase-config.js`** e sostituisci i valori `INSERISCI_...` con quelli copiati.

### 2. Regole di sicurezza

1. Apri **`firestore.rules`** e sostituisci `PRIMA_EMAIL@gmail.com` e `SECONDA_EMAIL@gmail.com` con le
   due email Google (in minuscolo) delle persone che useranno l'app.
2. Incolla il contenuto in Firestore Database > **Regole** > **Pubblica**.

Con queste regole solo i due account possono usare l'app, e ogni viaggio è leggibile solo dai suoi membri.

### 3. Pubblicazione su GitHub Pages

1. Crea un repository su GitHub (pubblico: serve per Pages nel piano gratuito; nel repository non ci sono dati,
   solo il codice. La configurazione Firebase non è un segreto: la protezione sono le regole del punto 2).
2. Carica **tutto il contenuto di questa cartella** nel repository (escluso `node_modules` se presente).
   Trascina anche le cartelle `icons`, `vendor` e `src` (la cartella intera, non il contenuto) e controlla sulla pagina del
   repository che compaiano tutte: senza `icons` l'app non si installa con la sua icona, senza `vendor` il PDF e la lettura degli scontrini non funzionano.
   Non caricare `firestore.rules` se il repository è pubblico: contiene le vostre email.
3. Settings > **Pages** > Source: branch `main`, cartella `/ (root)` > Save.
4. Dopo un minuto l'app è online su `https://TUO-UTENTE.github.io/NOME-REPO/`.
5. In Firebase: Authentication > Impostazioni > **Domini autorizzati** > Aggiungi dominio
   `TUO-UTENTE.github.io`.

### 4. Su Android

1. Apri l'indirizzo in Chrome, accedi con Google.
2. Menu (tre puntini) > **Installa app**. Se compare solo "Aggiungi a schermata Home" con una lettera grigia al posto
   dell'icona, le icone non sono state caricate: vedi la risoluzione problemi.
3. Crea un viaggio, vai nella scheda **Viaggio** e usa **Condividi** per inviare il link di invito all'altra persona.
   Aprendo il link e accedendo con il suo account Google, entra nel viaggio.

## Note e risoluzione problemi

- **"Accesso non autorizzato"**: l'email non è nell'elenco delle regole, oppure le regole non sono state pubblicate.
- **Errore `auth/unauthorized-domain`**: manca il dominio `github.io` tra i domini autorizzati (punto 3.5).
- **Il login Google non parte nell'app installata**: l'app usa una finestra popup e, se Android la blocca,
  passa al reindirizzamento. Se non funziona, esegui il primo accesso dal browser Chrome e poi riapri l'app installata.
- **Icona con una lettera grigia / "Errore nella creazione del PDF"**: nel repository mancano le cartelle `icons` e/o `vendor`.
  Verifica aprendo `https://TUO-UTENTE.github.io/NOME-REPO/icons/icon-192.png`: se vedi "File not found", ricarica le cartelle.
  Poi elimina la vecchia scorciatoia e reinstalla l'app con **Installa app**.
- **Icona personalizzata**: sostituisci i file in `icons/` (`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, con
  le stesse dimensioni) e incrementa `CACHE` in `sw.js`; poi reinstalla l'app.
- **Lettura dello scontrino**: la prima volta scarica il motore di lettura (circa 6 MB) e poi funziona anche offline.
  I dati letti vanno sempre controllati: l'importo viene cercato vicino alle diciture "Totale", "Importo pagato" e simili
  e, se non è chiaro, l'app propone gli importi trovati da toccare. Per un buon risultato inquadra solo lo scontrino,
  ben disteso e illuminato, su uno sfondo semplice. Se compare "Lettura non riuscita" controlla che nel repository
  esista la cartella `vendor/tesseract` (con `core` e `lang`). Il motore è configurato per l'italiano: per scontrini in
  altre lingue (per esempio polacco) va aggiunto il relativo file in `vendor/tesseract/lang` e la lingua in `src/receipt.js`.
- **Cambio non disponibile**: succede offline. Inserisci il cambio a mano nel campo dedicato.
- **PDF**: i font standard dei PDF non contengono i caratteri polacchi, le emoji e altri simboli. Nel PDF, ad esempio,
  "Łazienki" diventa "Lazienki" e le emoji vengono omesse. Nell'app e nel CSV il testo resta intatto.
- **Più di due persone**: la logica di ripartizione è già generica (parti uguali tra tutti i membri). Per aggiungere
  persone basta inserire le loro email in `firestore.rules`.
- **Aggiornare l'app dopo una modifica**: dopo aver cambiato i file, incrementa `CACHE` in `sw.js`
  (per esempio `spese-viaggio-v4`) così i telefoni scaricano la nuova versione.

## Sviluppo

I sorgenti sono in `src/`. Il file `app.js` è il risultato della compilazione (già incluso).

```
npm install
npm run build      # rigenera app.js
```

Per provare l'app in locale basta un server statico, per esempio `python3 -m http.server 8080`,
poi apri `http://localhost:8080` (il login Google funziona su localhost se il dominio è autorizzato in Firebase).

## Struttura dei dati (Firestore)

- `groups/{id}`: nome, valuta base, membri (`memberUids`, `members`), categorie.
- `groups/{id}/expenses/{id}`: descrizione, importo, valuta, cambio, importo in valuta base, data, categoria, chi ha pagato, tipo.
- `groups/{id}/payments/{id}`: rimborsi tra i membri.

Il piano gratuito di Firebase è ampiamente sufficiente per un uso in due.
