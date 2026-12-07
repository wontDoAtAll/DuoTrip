// Valute supportate dal servizio di cambio (tassi di riferimento BCE)
export const CURRENCIES = [
  ['EUR', 'Euro'],
  ['PLN', 'Złoty polacco'],
  ['USD', 'Dollaro USA'],
  ['GBP', 'Sterlina britannica'],
  ['CHF', 'Franco svizzero'],
  ['CZK', 'Corona ceca'],
  ['HUF', 'Fiorino ungherese'],
  ['RON', 'Leu rumeno'],
  ['BGN', 'Lev bulgaro'],
  ['DKK', 'Corona danese'],
  ['NOK', 'Corona norvegese'],
  ['SEK', 'Corona svedese'],
  ['ISK', 'Corona islandese'],
  ['TRY', 'Lira turca'],
  ['AUD', 'Dollaro australiano'],
  ['CAD', 'Dollaro canadese'],
  ['NZD', 'Dollaro neozelandese'],
  ['JPY', 'Yen giapponese'],
  ['CNY', 'Yuan cinese'],
  ['HKD', 'Dollaro di Hong Kong'],
  ['SGD', 'Dollaro di Singapore'],
  ['KRW', 'Won sudcoreano'],
  ['THB', 'Baht thailandese'],
  ['IDR', 'Rupia indonesiana'],
  ['MYR', 'Ringgit malese'],
  ['PHP', 'Peso filippino'],
  ['INR', 'Rupia indiana'],
  ['ILS', 'Nuovo siclo israeliano'],
  ['ZAR', 'Rand sudafricano'],
  ['MXN', 'Peso messicano'],
  ['BRL', 'Real brasiliano'],
];

export const DEFAULT_CATEGORIES = [
  { id: 'ristoranti', name: 'Ristoranti', icon: '🍽️' },
  { id: 'caffe', name: 'Caffè e bar', icon: '☕' },
  { id: 'musei', name: 'Musei e attrazioni', icon: '🏛️' },
  { id: 'trasporti', name: 'Trasporti', icon: '🚌' },
  { id: 'alloggio', name: 'Alloggio', icon: '🏨' },
  { id: 'supermercato', name: 'Supermercato', icon: '🛒' },
  { id: 'shopping', name: 'Shopping e souvenir', icon: '🛍️' },
  { id: 'altro', name: 'Altro', icon: '🏷️' },
];

// short = true: solo il codice (per i campi stretti, come la valuta accanto all'importo)
export const currencyOptions = (selected, short = false) =>
  CURRENCIES.map(([c, n]) => `<option value="${c}"${c === selected ? ' selected' : ''}>${short ? c : `${c} · ${n}`}</option>`).join('');
