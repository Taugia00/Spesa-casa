// app.js — la logica del sito "Spesa di casa".
// Scritto in JavaScript "prudente" (niente ?. o ??) per funzionare anche su iPhone non recenti.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, deleteField, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { normalizza, idDaNome, centesimiDaTesto, euro, prezzoMinimo, calcolaConviene } from './calc.js';
import { righeScontrino, totaleScontrino, riconosciNegozio, indovinaArticolo, codiceValido } from './scontrino.js';
import { avviaScanner, fermaScanner, cercaProdotto, leggiFoto } from './strumenti.js';

// ---------------------------------------------------------------------------
// Configurazione web di Firebase. NON è segreta: serve al browser per sapere
// a quale progetto collegarsi. La protezione vera sono le regole di Firestore.
// ---------------------------------------------------------------------------
var firebaseConfig = {
  apiKey: 'AIzaSyAyHzNM3u3mzciC58pT8oyJpw9EQe6yXdM',
  authDomain: 'spesa-casa-63899.firebaseapp.com',
  projectId: 'spesa-casa-63899',
  storageBucket: 'spesa-casa-63899.firebasestorage.app',
  messagingSenderId: '974477271041',
  appId: '1:974477271041:web:de33d2f30871e64fe86000'
};

var LISTE = [
  { id: 'comune', nome: 'Comune', colore: '#1d5fd1' },
  { id: 'tao', nome: 'TAO', colore: '#0a7a72' },
  { id: 'enri', nome: 'Enri', colore: '#c25705' }
];
var NEGOZI_INIZIALI = [
  { id: 'deco', nome: 'Decò', indirizzo: 'Via Palmara', distanza: '180 m' },
  { id: 'eurospin', nome: 'Eurospin', indirizzo: 'Via G. La Farina 209', distanza: '650 m' },
  { id: 'carrefour', nome: 'Carrefour', indirizzo: 'Via G. La Farina 237', distanza: '650 m' },
  { id: 'ard', nome: 'ARD Discount', indirizzo: 'Largo Seggiola 46', distanza: '810 m' },
  { id: 'conad', nome: 'Conad', indirizzo: 'Via Ugo Bassi', distanza: '900 m' },
  { id: 'md', nome: 'MD', indirizzo: 'Viale Italia 107', distanza: '1,1 km' },
  { id: 'coop', nome: 'Coop', indirizzo: 'Piazza XX Settembre', distanza: '1,4 km' }
];
var RACCOLTE = ['articoli', 'prezzi', 'preferiti', 'negozi', 'codici', 'alias'];
var CODICE_OK = /^[A-Za-z0-9_-]{16,64}$/;
var LS = { codice: 'spesa.codice', io: 'spesa.io', vista: 'spesa.vista', presiAperti: 'spesa.presiAperti' };

// Stato dell'app (tutto in memoria, aggiornato in tempo reale da Firestore)
var S = {
  codice: null, io: null, vista: 'comune', filtro: 'tutte',
  articoli: [], prezzi: {}, preferiti: [], negozi: [], codici: {}, alias: {},
  grezzi: { articoli: [], prezzi: [], preferiti: [], negozi: [], codici: [], alias: [] },
  arrivati: false, sincronizzato: false, lento: false, errore: null,
  negoziCreati: false, schedaId: null
};
var db = null;

// ---------------------------------------------------------------------------
// Piccoli aiuti
// ---------------------------------------------------------------------------
function $(id) { return document.getElementById(id); }

function el(tag, attr, figli) {
  var n = document.createElement(tag);
  if (attr) Object.keys(attr).forEach(function (k) {
    var v = attr[k];
    if (v === null || v === undefined || v === false) return;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v);
  });
  (figli || []).forEach(function (f) {
    if (f === null || f === undefined) return;
    n.appendChild(typeof f === 'string' ? document.createTextNode(f) : f);
  });
  return n;
}

function leggi(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function scrivi(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* modalità privata */ } }
function togli(k) { try { localStorage.removeItem(k); } catch (e) { /* niente */ } }

var timerToast = null;
function toast(testo) {
  var t = $('toast');
  t.textContent = testo;
  t.hidden = false;
  clearTimeout(timerToast);
  timerToast = setTimeout(function () { t.hidden = true; }, 2800);
}

function nomeLista(id) {
  for (var i = 0; i < LISTE.length; i++) if (LISTE[i].id === id) return LISTE[i].nome;
  return id;
}

function quando(ms) {
  if (!ms) return '';
  var d = new Date(ms), oggi = new Date();
  if (d.toDateString() === oggi.toDateString()) {
    return 'oggi ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
}

function maiuscolaIniziale(s) {
  s = String(s).replace(/\s+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// "1,1 km" -> 1100 ; "180 m" -> 180 ; altro -> molto lontano (va in fondo)
function metri(testo) {
  var m = String(testo || '').replace(',', '.').match(/([\d.]+)\s*(km|m)\b/i);
  if (!m) return 99999;
  var n = parseFloat(m[1]);
  return m[2].toLowerCase() === 'km' ? Math.round(n * 1000) : Math.round(n);
}

// Tocca due volte per confermare (per le azioni che cancellano)
function doppioTocco(btn, testoConferma, azione) {
  if (btn.classList.contains('conferma')) {
    clearTimeout(btn._timer);
    btn.classList.remove('conferma');
    btn.textContent = btn._testo;
    azione();
    return;
  }
  btn._testo = btn.textContent;
  btn.classList.add('conferma');
  btn.textContent = testoConferma;
  btn._timer = setTimeout(function () {
    btn.classList.remove('conferma');
    btn.textContent = btn._testo;
  }, 4000);
}

function errSalvataggio(e) {
  console.error(e);
  toast('Non sono riuscito a salvare: ' + (e && e.code ? e.code : 'errore'));
}

function stellaSvg(piena) {
  var ns = 'http://www.w3.org/2000/svg';
  var svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  var p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z');
  p.setAttribute('fill', piena ? 'currentColor' : 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2');
  p.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(p);
  return svg;
}

function cartellino(best, inline) {
  if (!best) return null;
  return el('span', { class: 'cartellino' + (inline ? ' inline' : ''), title: 'Prezzo più basso' }, [
    el('span', { class: 'prezzo', text: euro(best.prezzo) }),
    el('span', { class: 'dove', text: best.negozio.nome })
  ]);
}

// ---------------------------------------------------------------------------
// Codice casa e identità
// ---------------------------------------------------------------------------
function codiceDa(testo) {
  var t = String(testo || '').trim();
  var i = t.indexOf('#');
  if (i >= 0) t = t.slice(i + 1);
  try { t = decodeURIComponent(t); } catch (e) { /* lascia com'è */ }
  return CODICE_OK.test(t) ? t : null;
}

function nuovoCodice() {
  var alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  var b = new Uint8Array(24);
  crypto.getRandomValues(b);
  var s = '';
  for (var i = 0; i < b.length; i++) s += alfabeto.charAt(b[i] % alfabeto.length);
  return s;
}

function linkCasa() {
  return location.origin + location.pathname + '#' + S.codice;
}

// Tiene il codice anche nell'indirizzo: così "Aggiungi a Home" su iPhone
// si porta dietro il codice (l'icona Home ha una memoria separata da Safari).
function metticodiceNellIndirizzo() {
  if (location.hash !== '#' + S.codice && history.replaceState) {
    history.replaceState(null, '', location.pathname + location.search + '#' + S.codice);
  }
}

function mostraSchermata(quale) {
  $('schermata-codice').hidden = quale !== 'codice';
  $('schermata-chi').hidden = quale !== 'chi';
  $('app').hidden = quale !== 'app';
  $('schede').hidden = quale !== 'app';
  $('btn-chi').hidden = quale !== 'app';
}

function inizio() {
  S.codice = codiceDa(location.hash) || codiceDa(leggi(LS.codice));
  if (!S.codice) { mostraSchermata('codice'); return; }
  scrivi(LS.codice, S.codice);
  metticodiceNellIndirizzo();

  S.io = leggi(LS.io);
  if (S.io !== 'TAO' && S.io !== 'Enri') { mostraSchermata('chi'); return; }

  $('btn-chi').textContent = 'Sei ' + S.io;
  mostraSchermata('app');
  var v = leggi(LS.vista);
  vai(v && /^(comune|tao|enri|conviene|negozi)$/.test(v) ? v : 'comune');
  if (!db) collega();
}

$('form-codice').addEventListener('submit', function (e) {
  e.preventDefault();
  var c = codiceDa($('in-codice').value);
  if (!c) { toast('Codice non valido: servono almeno 16 lettere o numeri'); return; }
  scrivi(LS.codice, c);
  location.hash = c;
  inizio();
});

$('btn-nuovo-codice').addEventListener('click', function () {
  var c = nuovoCodice();
  scrivi(LS.codice, c);
  location.hash = c;
  inizio();
  toast('Codice creato. Mandalo dalla scheda Negozi → Copia il link');
});

Array.prototype.forEach.call(document.querySelectorAll('[data-sono]'), function (b) {
  b.addEventListener('click', function () {
    scrivi(LS.io, b.getAttribute('data-sono'));
    inizio();
  });
});

$('btn-chi').addEventListener('click', function () { mostraSchermata('chi'); });

window.addEventListener('hashchange', function () {
  var c = codiceDa(location.hash);
  if (c && c !== S.codice) { scrivi(LS.codice, c); location.reload(); }
});

// ---------------------------------------------------------------------------
// Collegamento a Firebase
// ---------------------------------------------------------------------------
function col(nome) { return collection(db, 'case', S.codice, nome); }

function collega() {
  var app = initializeApp(firebaseConfig);
  try {
    // Persistenza offline: i dati restano sul telefono e le modifiche
    // fatte senza rete partono appena torna la connessione.
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
  } catch (e) {
    console.warn('Persistenza offline non disponibile', e);
    db = initializeFirestore(app, { localCache: memoryLocalCache() });
  }

  setTimeout(function () {
    if (!S.sincronizzato) { S.lento = true; aggiornaAvviso(); }
  }, 10000);

  var auth = getAuth(app);
  var avviato = false;
  onAuthStateChanged(auth, function (utente) {
    if (utente && !avviato) { avviato = true; ascolta(); }
  });
  signInAnonymously(auth).catch(function (e) {
    console.error(e);
    // Senza rete ma già entrato in passato: onAuthStateChanged parte lo stesso.
    if (!avviato) {
      S.errore = 'Accesso non riuscito (' + (e.code || 'errore') + '). Controlla la connessione e ricarica la pagina.';
      aggiornaAvviso();
    }
  });
}

function ascolta() {
  var opz = { includeMetadataChanges: true };
  function errore(e) {
    console.error(e);
    S.errore = e.code === 'permission-denied'
      ? 'Il database ha rifiutato l\'accesso. Il codice casa è giusto?'
      : 'Errore nel caricamento dei dati (' + (e.code || 'errore') + ').';
    aggiornaAvviso();
  }
  function grezzi(snap) {
    return snap.docs.map(function (d) { return { id: d.id, dati: d.data() }; });
  }

  onSnapshot(col('articoli'), opz, function (snap) {
    S.grezzi.articoli = grezzi(snap);
    S.articoli = S.grezzi.articoli.map(function (g) {
      var a = Object.assign({ id: g.id }, g.dati);
      a.norm = normalizza(a.nome);
      a.qta = a.qta > 0 ? Math.round(a.qta) : 1;
      return a;
    });
    S.arrivati = true;
    if (!snap.metadata.fromCache) { S.sincronizzato = true; S.lento = false; }
    aggiornaAvviso();
    disegna();
  }, errore);

  onSnapshot(col('prezzi'), function (snap) {
    S.grezzi.prezzi = grezzi(snap);
    S.prezzi = {};
    S.grezzi.prezzi.forEach(function (g) {
      var n = g.dati.norm || normalizza(g.dati.nome);
      S.prezzi[n] = { id: g.id, nome: g.dati.nome, p: g.dati.p || {} };
    });
    disegna();
  }, errore);

  onSnapshot(col('preferiti'), function (snap) {
    S.grezzi.preferiti = grezzi(snap);
    S.preferiti = S.grezzi.preferiti.map(function (g) { return Object.assign({ id: g.id }, g.dati); });
    disegna();
  }, errore);

  onSnapshot(col('codici'), function (snap) {
    S.grezzi.codici = grezzi(snap);
    S.codici = {};
    S.grezzi.codici.forEach(function (g) { S.codici[g.id] = g.dati; });
  }, function (e) { console.warn('codici non disponibili', e); });

  onSnapshot(col('alias'), function (snap) {
    S.grezzi.alias = grezzi(snap);
    S.alias = {};
    S.grezzi.alias.forEach(function (g) { if (g.dati.riga && g.dati.norm) S.alias[normalizza(g.dati.riga)] = g.dati.norm; });
  }, function (e) { console.warn('alias non disponibili', e); });

  onSnapshot(col('negozi'), opz, function (snap) {
    S.grezzi.negozi = grezzi(snap);
    // Prima volta in questa casa: crea i supermercati di partenza.
    if (snap.empty && !snap.metadata.fromCache && !S.negoziCreati) {
      S.negoziCreati = true;
      var b = writeBatch(db);
      NEGOZI_INIZIALI.forEach(function (n, i) {
        b.set(doc(col('negozi'), n.id), {
          nome: n.nome, indirizzo: n.indirizzo, distanza: n.distanza, metri: metri(n.distanza), ordine: i, creatoIl: Date.now()
        });
      });
      b.commit().catch(errSalvataggio);
    }
    S.negozi = S.grezzi.negozi.map(function (g) { return Object.assign({ id: g.id }, g.dati); });
    S.negozi.sort(function (a, b) {
      return (a.metri || 99999) - (b.metri || 99999) || (a.ordine === undefined ? 99 : a.ordine) -
        (b.ordine === undefined ? 99 : b.ordine) || String(a.nome).localeCompare(b.nome, 'it');
    });
    disegna();
  }, errore);
}

// ---------------------------------------------------------------------------
// Avvisi: offline, caricamento lento, errori
// ---------------------------------------------------------------------------
function aggiornaAvviso() {
  var a = $('avviso');
  var testo = '', errore = false;
  if (S.errore) { testo = S.errore; errore = true; }
  else if (!navigator.onLine) {
    testo = 'Sei senza connessione. Puoi continuare: le modifiche partono appena torna la rete.';
  } else if (S.lento && !S.arrivati) {
    testo = 'I dati non si sono caricati in 10 secondi. Controlla la connessione o ricarica la pagina.';
    errore = true;
  } else if (S.lento) {
    testo = 'Non riesco a sincronizzare da 10 secondi: stai vedendo i dati salvati su questo dispositivo.';
  }
  a.textContent = testo;
  a.className = 'avviso' + (errore ? ' errore' : '');
  a.hidden = !testo;
}
window.addEventListener('online', aggiornaAvviso);
window.addEventListener('offline', aggiornaAvviso);

// ---------------------------------------------------------------------------
// Navigazione fra le schede
// ---------------------------------------------------------------------------
function vai(vista) {
  S.vista = vista;
  scrivi(LS.vista, vista);
  var eLista = vista === 'comune' || vista === 'tao' || vista === 'enri';
  document.body.setAttribute('data-lista', eLista ? vista : 'altro');
  $('vista-lista').hidden = !eLista;
  $('vista-conviene').hidden = vista !== 'conviene';
  $('vista-negozi').hidden = vista !== 'negozi';
  Array.prototype.forEach.call(document.querySelectorAll('.schede button'), function (b) {
    b.classList.toggle('attivo', b.getAttribute('data-vista') === vista);
  });
  var colore = '#2b3038';
  LISTE.forEach(function (l) { if (l.id === vista) colore = l.colore; });
  document.querySelector('meta[name="theme-color"]').setAttribute('content', colore);
  $('suggerimenti').textContent = '';
  disegna();
  window.scrollTo(0, 0);
}

Array.prototype.forEach.call(document.querySelectorAll('.schede button'), function (b) {
  b.addEventListener('click', function () { vai(b.getAttribute('data-vista')); });
});

function disegna() {
  if ($('app').hidden) return;
  if (S.vista === 'conviene') disegnaConviene();
  else if (S.vista === 'negozi') disegnaNegozi();
  else disegnaLista();
  if (S.schedaId) aggiornaScheda();
}

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------
function prezziDi(norm) { return S.prezzi[norm] ? S.prezzi[norm].p : null; }
function idPreferito(lista, norm) { return lista + '_' + idDaNome(norm); }
function ePreferito(lista, norm) {
  var id = idPreferito(lista, norm);
  for (var i = 0; i < S.preferiti.length; i++) if (S.preferiti[i].id === id) return true;
  return false;
}

function rigaArticolo(a) {
  var best = prezzoMinimo(prezziDi(a.norm), S.negozi);
  var meta = a.preso
    ? 'preso da ' + (a.presoDa || '?') + ' · ' + quando(a.presoIl)
    : 'aggiunto da ' + (a.aggiuntoDa || '?') + ' · ' + quando(a.creatoIl);
  var pref = ePreferito(a.lista, a.norm);
  return el('li', { class: 'riga' + (a.preso ? ' preso' : ''), 'data-id': a.id }, [
    el('button', { class: 'spunta', type: 'button', 'data-azione': 'spunta',
      'aria-label': (a.preso ? 'Rimetti in lista ' : 'Segna come preso ') + a.nome },
      [el('span', { class: 'cerchio' })]),
    el('button', { class: 'corpo', type: 'button', 'data-azione': 'apri', 'aria-label': 'Apri scheda di ' + a.nome }, [
      el('span', { class: 'nome' }, [
        a.qta > 1 ? el('span', { class: 'qta', text: a.qta + ' × ' }) : null,
        a.nome
      ]),
      el('span', { class: 'meta', text: meta })
    ]),
    cartellino(best),
    el('button', { class: 'stella' + (pref ? ' attiva' : ''), type: 'button', 'data-azione': 'stella',
      'aria-pressed': pref ? 'true' : 'false', 'aria-label': (pref ? 'Togli dai preferiti ' : 'Metti nei preferiti ') + a.nome },
      [stellaSvg(pref)])
  ]);
}

function disegnaLista() {
  var lista = S.vista;
  var mie = S.articoli.filter(function (a) { return a.lista === lista; });
  var daPrendere = mie.filter(function (a) { return !a.preso; })
    .sort(function (a, b) { return a.nome.localeCompare(b.nome, 'it'); });
  var presi = mie.filter(function (a) { return a.preso; })
    .sort(function (a, b) { return (b.presoIl || 0) - (a.presoIl || 0); });

  var ul = $('lista-da-prendere');
  ul.textContent = '';
  daPrendere.forEach(function (a) { ul.appendChild(rigaArticolo(a)); });
  $('lista-vuota').hidden = daPrendere.length > 0 || !S.arrivati;

  var up = $('lista-presi');
  up.textContent = '';
  presi.forEach(function (a) { up.appendChild(rigaArticolo(a)); });
  $('n-presi').textContent = presi.length;
  var aperti = leggi(LS.presiAperti) !== 'no';
  $('box-presi').hidden = !aperti;
  $('btn-presi').setAttribute('aria-expanded', aperti ? 'true' : 'false');
  $('btn-svuota').hidden = presi.length === 0;

  // Chip dei preferiti
  var chips = $('preferiti');
  chips.textContent = '';
  S.preferiti.filter(function (p) { return p.lista === lista; })
    .sort(function (a, b) { return a.nome.localeCompare(b.nome, 'it'); })
    .forEach(function (p) {
      chips.appendChild(el('span', { class: 'chip', 'data-id': p.id }, [
        el('button', { class: 'chip-nome', type: 'button', 'data-azione': 'chip-aggiungi', text: p.nome,
          'aria-label': 'Aggiungi ' + p.nome }),
        el('button', { class: 'chip-via', type: 'button', 'data-azione': 'chip-togli', text: '×',
          'aria-label': 'Togli ' + p.nome + ' dai preferiti' })
      ]));
    });
}

function articolo(id) {
  for (var i = 0; i < S.articoli.length; i++) if (S.articoli[i].id === id) return S.articoli[i];
  return null;
}

function aggiungi(nome, qta, lista) {
  nome = maiuscolaIniziale(nome);
  var norm = normalizza(nome);
  if (!norm) return;
  qta = Math.min(99, Math.max(1, parseInt(qta, 10) || 1));
  var stesse = S.articoli.filter(function (a) { return a.lista === lista && a.norm === norm; });
  var attivo = stesse.filter(function (a) { return !a.preso; })[0];
  if (attivo) {
    toast('"' + attivo.nome + '" c\'è già nella lista ' + nomeLista(lista));
    return;
  }
  if (stesse.length) {
    updateDoc(doc(col('articoli'), stesse[0].id), {
      preso: false, presoDa: deleteField(), presoIl: deleteField(),
      qta: qta, aggiuntoDa: S.io, creatoIl: Date.now()
    }).catch(errSalvataggio);
    toast('"' + stesse[0].nome + '" era già stato preso: rimesso in lista');
    return;
  }
  // Se il nome esiste già altrove, uso la scrittura già nota (es. "Caffè" e non "caffe")
  var noto = S.prezzi[norm] ? S.prezzi[norm].nome : null;
  setDoc(doc(col('articoli')), {
    nome: noto || nome, qta: qta, lista: lista, preso: false,
    aggiuntoDa: S.io, creatoIl: Date.now()
  }).catch(errSalvataggio);
}

$('form-aggiungi').addEventListener('submit', function (e) {
  e.preventDefault();
  var v = $('in-nome').value;
  if (!normalizza(v)) return;
  aggiungi(v, $('in-qta').value, S.vista);
  $('in-nome').value = '';
  $('in-qta').value = 1;
  $('suggerimenti').textContent = '';
});

// Suggerimenti: nomi già usati in qualsiasi lista, nei prezzi o nei preferiti
function nomiNoti() {
  var m = {};
  function metti(nome) { var n = normalizza(nome); if (n && !m[n]) m[n] = nome; }
  S.articoli.forEach(function (a) { metti(a.nome); });
  Object.keys(S.prezzi).forEach(function (k) { metti(S.prezzi[k].nome); });
  S.preferiti.forEach(function (p) { metti(p.nome); });
  Object.keys(S.codici).forEach(function (k) { metti(S.codici[k].nome); });
  return m;
}

$('in-nome').addEventListener('input', function () {
  var q = normalizza(this.value);
  var box = $('suggerimenti');
  box.textContent = '';
  if (!q) return;
  var noti = nomiNoti();
  var inLista = {};
  S.articoli.forEach(function (a) { if (a.lista === S.vista && !a.preso) inLista[a.norm] = true; });
  var trovati = Object.keys(noti).filter(function (n) { return n !== q && n.indexOf(q) >= 0 && !inLista[n]; })
    .sort(function (a, b) { return (a.indexOf(q) - b.indexOf(q)) || a.localeCompare(b, 'it'); })
    .slice(0, 6);
  trovati.forEach(function (n) {
    box.appendChild(el('button', { type: 'button', 'data-nome': noti[n], text: noti[n] }));
  });
});

$('suggerimenti').addEventListener('click', function (e) {
  var b = e.target.closest('button');
  if (!b) return;
  aggiungi(b.getAttribute('data-nome'), $('in-qta').value, S.vista);
  $('in-nome').value = '';
  $('in-qta').value = 1;
  this.textContent = '';
});

function clickRiga(e) {
  var b = e.target.closest('[data-azione]');
  if (!b) return;
  var li = b.closest('[data-id]');
  var a = articolo(li.getAttribute('data-id'));
  if (!a) return;
  var azione = b.getAttribute('data-azione');
  if (azione === 'spunta') {
    var dati = a.preso
      ? { preso: false, presoDa: deleteField(), presoIl: deleteField() }
      : { preso: true, presoDa: S.io, presoIl: Date.now() };
    updateDoc(doc(col('articoli'), a.id), dati).catch(errSalvataggio);
  } else if (azione === 'apri') {
    apriScheda(a.id, false);
  } else if (azione === 'stella') {
    var id = idPreferito(a.lista, a.norm);
    if (ePreferito(a.lista, a.norm)) deleteDoc(doc(col('preferiti'), id)).catch(errSalvataggio);
    else setDoc(doc(col('preferiti'), id), { nome: a.nome, norm: a.norm, lista: a.lista }).catch(errSalvataggio);
  }
}
$('lista-da-prendere').addEventListener('click', clickRiga);
$('lista-presi').addEventListener('click', clickRiga);

$('preferiti').addEventListener('click', function (e) {
  var b = e.target.closest('[data-azione]');
  if (!b) return;
  var id = b.closest('.chip').getAttribute('data-id');
  var p = S.preferiti.filter(function (x) { return x.id === id; })[0];
  if (!p) return;
  if (b.getAttribute('data-azione') === 'chip-togli') {
    deleteDoc(doc(col('preferiti'), id)).catch(errSalvataggio);
  } else {
    aggiungi(p.nome, 1, p.lista);
  }
});

$('btn-presi').addEventListener('click', function () {
  var aperti = leggi(LS.presiAperti) !== 'no';
  scrivi(LS.presiAperti, aperti ? 'no' : 'si');
  disegnaLista();
});

$('btn-svuota').addEventListener('click', function () {
  var lista = S.vista;
  var presi = S.articoli.filter(function (a) { return a.lista === lista && a.preso; });
  doppioTocco(this, 'Tocca ancora per eliminarne ' + presi.length, function () {
    var b = writeBatch(db);
    presi.forEach(function (a) { b.delete(doc(col('articoli'), a.id)); });
    b.commit().catch(errSalvataggio);
    toast('Presi eliminati');
  });
});

// ---------------------------------------------------------------------------
// Scheda articolo
// ---------------------------------------------------------------------------
function apriScheda(id, suiPrezzi) {
  S.schedaId = id;
  $('velo').hidden = false;
  $('scheda').hidden = false;
  disegnaPrezziScheda();
  aggiornaScheda();
  var primo = $('scheda-prezzi').querySelector('input');
  if (suiPrezzi && primo) primo.focus();
  else $('scheda-chiudi').focus();
}

function chiudiScheda() {
  S.schedaId = null;
  var eLista = S.vista === 'comune' || S.vista === 'tao' || S.vista === 'enri';
  document.body.setAttribute('data-lista', eLista ? S.vista : 'altro');
  $('velo').hidden = true;
  $('scheda').hidden = true;
  var b = $('scheda-elimina');
  if (b.classList.contains('conferma')) { clearTimeout(b._timer); b.classList.remove('conferma'); b.textContent = b._testo; }
}
$('scheda-chiudi').addEventListener('click', chiudiScheda);
$('velo').addEventListener('click', function () {
  if (!$('finestra').hidden) chiudiFinestra(); else chiudiScheda();
});
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  if (!$('scanner').hidden) chiudiScanner();
  else if (!$('finestra').hidden) chiudiFinestra();
  else if (S.schedaId) chiudiScheda();
});

function aggiornaScheda() {
  var a = articolo(S.schedaId);
  if (!a) { chiudiScheda(); return; }
  document.body.setAttribute('data-lista', a.lista);
  $('scheda-titolo').textContent = a.nome;
  $('scheda-info').textContent = 'Lista ' + nomeLista(a.lista) +
    ' · aggiunto da ' + (a.aggiuntoDa || '?') + ' ' + quando(a.creatoIl) +
    (a.preso ? ' · preso da ' + (a.presoDa || '?') + ' ' + quando(a.presoIl) : '');
  $('qta-valore').textContent = a.qta;

  var sp = $('scheda-sposta');
  sp.textContent = '';
  LISTE.forEach(function (l) {
    sp.appendChild(el('button', { type: 'button', 'data-lista': l.id, class: l.id === a.lista ? 'attivo' : null,
      'aria-pressed': l.id === a.lista ? 'true' : 'false', text: l.nome }));
  });

  // Ridisegna i prezzi solo se non stai scrivendo dentro un campo
  if (!$('scheda-prezzi').contains(document.activeElement)) disegnaPrezziScheda();
}

function disegnaPrezziScheda() {
  var a = articolo(S.schedaId);
  if (!a) return;
  var p = prezziDi(a.norm) || {};
  var best = prezzoMinimo(p, S.negozi);
  var box = $('scheda-prezzi');
  box.textContent = '';
  S.negozi.forEach(function (n) {
    var idInput = 'prezzo-' + n.id;
    var v = typeof p[n.id] === 'number' ? euro(p[n.id]).replace(' €', '') : '';
    var minimo = best && best.negozio.id === n.id;
    box.appendChild(el('div', { class: 'riga-prezzo' + (minimo ? ' minimo' : '') }, [
      el('label', { for: idInput, text: n.nome }),
      el('input', { id: idInput, 'data-negozio': n.id, inputmode: 'decimal', placeholder: '— €',
        autocomplete: 'off', value: v, 'aria-label': 'Prezzo da ' + n.nome + ' in euro' })
    ]));
  });
  if (!S.negozi.length) box.appendChild(el('p', { class: 'piccolo', text: 'Nessun supermercato: aggiungili dalla scheda Negozi.' }));
}

$('scheda-prezzi').addEventListener('change', function (e) {
  var inp = e.target;
  var idNeg = inp.getAttribute('data-negozio');
  var a = articolo(S.schedaId);
  if (!idNeg || !a) return;
  var ref = doc(col('prezzi'), idDaNome(a.norm));
  var testo = inp.value.trim();
  if (testo === '') {
    if (prezziDi(a.norm) && typeof prezziDi(a.norm)[idNeg] === 'number') {
      updateDoc(ref, 'p.' + idNeg, deleteField()).catch(errSalvataggio);
      toast('Prezzo tolto');
    }
    return;
  }
  var c = centesimiDaTesto(testo);
  if (c === null) {
    toast('Prezzo non valido. Scrivi per esempio 1,29');
    inp.value = '';
    return;
  }
  inp.value = euro(c).replace(' €', '');
  var p = {}; p[idNeg] = c;
  setDoc(ref, { nome: a.nome, norm: a.norm, p: p, aggiornatoIl: Date.now(), aggiornatoDa: S.io }, { merge: true })
    .catch(errSalvataggio);
  toast('Prezzo salvato');
});

function cambiaQta(delta) {
  var a = articolo(S.schedaId);
  if (!a) return;
  var q = Math.min(99, Math.max(1, a.qta + delta));
  if (q === a.qta) return;
  $('qta-valore').textContent = q;
  updateDoc(doc(col('articoli'), a.id), { qta: q }).catch(errSalvataggio);
}
$('qta-meno').addEventListener('click', function () { cambiaQta(-1); });
$('qta-piu').addEventListener('click', function () { cambiaQta(1); });

$('scheda-sposta').addEventListener('click', function (e) {
  var b = e.target.closest('button');
  var a = articolo(S.schedaId);
  if (!b || !a) return;
  var dest = b.getAttribute('data-lista');
  if (dest === a.lista) return;
  var doppio = S.articoli.filter(function (x) { return x.lista === dest && x.norm === a.norm && !x.preso; })[0];
  if (doppio && !a.preso) { toast('"' + a.nome + '" c\'è già nella lista ' + nomeLista(dest)); return; }
  updateDoc(doc(col('articoli'), a.id), { lista: dest }).catch(errSalvataggio);
  toast('Spostato nella lista ' + nomeLista(dest));
  chiudiScheda();
});

$('scheda-elimina').addEventListener('click', function () {
  var a = articolo(S.schedaId);
  if (!a) return;
  doppioTocco(this, 'Tocca ancora per eliminare', function () {
    deleteDoc(doc(col('articoli'), a.id)).catch(errSalvataggio);
    toast('"' + a.nome + '" eliminato');
    chiudiScheda();
  });
});

// ---------------------------------------------------------------------------
// Conviene
// ---------------------------------------------------------------------------
$('filtro-conviene').addEventListener('click', function (e) {
  var b = e.target.closest('button');
  if (!b) return;
  S.filtro = b.getAttribute('data-filtro');
  Array.prototype.forEach.call(this.querySelectorAll('button'), function (x) {
    x.classList.toggle('attivo', x === b);
  });
  disegnaConviene();
});

function disegnaConviene() {
  var box = $('conviene');
  box.textContent = '';
  var arts = S.articoli.filter(function (a) {
    return !a.preso && (S.filtro === 'tutte' || a.lista === S.filtro);
  }).sort(function (a, b) { return a.nome.localeCompare(b.nome, 'it'); });

  if (!arts.length) {
    box.appendChild(el('p', { class: 'vuoto', text: 'Niente da comprare in questa lista.' }));
    return;
  }
  var prezziMappa = {};
  Object.keys(S.prezzi).forEach(function (k) { prezziMappa[k] = S.prezzi[k].p; });
  var r = calcolaConviene(arts, prezziMappa, S.negozi);
  var conLista = S.filtro === 'tutte';

  // Spesa stimata
  box.appendChild(el('div', { class: 'riquadro' }, [
    el('div', { class: 'grande-totale' }, [
      el('div', null, [
        el('h3', { text: 'Spesa stimata' }),
        el('p', { class: 'piccolo', text: 'Comprando ogni articolo dove costa meno. ' +
          r.nConPrezzo + ' articoli su ' + arts.length + ' hanno un prezzo.' })
      ]),
      el('span', { class: 'cartellino' }, [el('span', { class: 'prezzo', text: euro(r.totale) })])
    ])
  ]));

  // Risparmio
  var testoRisp;
  if (r.nConPrezzo === 0) {
    testoRisp = [el('span', { text: 'Inserisci qualche prezzo per vedere dove conviene andare.' })];
  } else if (!r.migliore) {
    testoRisp = [el('span', { text: 'Nessun supermercato ha il prezzo di tutti gli articoli, quindi non posso confrontare con un negozio solo.' })];
  } else if (r.risparmio > 0) {
    testoRisp = [
      'Spezzando la spesa risparmi ', el('strong', { text: euro(r.risparmio) }),
      ' rispetto al miglior negozio singolo (' + r.migliore.negozio.nome + ', ' + euro(r.migliore.totale) + ').'
    ];
  } else {
    testoRisp = ['Spezzare non fa risparmiare: vai solo da ', el('strong', { text: r.migliore.negozio.nome }),
      ' (' + euro(r.migliore.totale) + ').'];
  }
  box.appendChild(el('div', { class: 'riquadro risparmio' }, testoRisp));

  // Raggruppati per supermercato
  if (r.perNegozio.length) box.appendChild(el('h2', { text: 'Dove comprare cosa' }));
  r.perNegozio.forEach(function (g) {
    var righe = g.righe.map(function (x) {
      return el('div', { class: 'riga-conto' }, [
        el('span', { text: (x.qta > 1 ? x.qta + ' × ' : '') + x.articolo.nome +
          (conLista ? ' · ' + nomeLista(x.articolo.lista) : '') }),
        el('span', { class: 'num', text: (x.qta > 1 ? '(' + euro(x.prezzo) + ') ' : '') + euro(x.totale) })
      ]);
    });
    righe.push(el('div', { class: 'riga-conto subtotale' }, [
      el('span', { text: 'Subtotale' }), el('span', { class: 'num', text: euro(g.subtotale) })
    ]));
    box.appendChild(el('div', { class: 'riquadro' }, [el('h3', { text: g.negozio.nome })].concat(righe)));
  });

  // Se vai in un solo negozio
  if (r.nConPrezzo > 0) {
    box.appendChild(el('h2', { text: 'Se vai in un solo negozio' }));
    var corpo = r.singolo.map(function (s) {
      var migl = r.migliore && r.migliore.negozio.id === s.negozio.id;
      return el('tr', { class: migl ? 'migliore' : null }, [
        el('td', null, [s.negozio.nome, migl ? el('span', { class: 'etichetta', text: 'il più basso' }) : null]),
        el('td', { class: 'num', text: s.coperti + '/' + r.nConPrezzo }),
        el('td', { class: 'num', text: s.coperti ? euro(s.totale) : '—' })
      ]);
    });
    box.appendChild(el('div', { class: 'riquadro' }, [
      el('table', null, [
        el('thead', null, [el('tr', null, [
          el('th', { text: 'Negozio' }), el('th', { class: 'num', text: 'Articoli' }), el('th', { class: 'num', text: 'Totale' })
        ])]),
        el('tbody', null, corpo)
      ]),
      el('p', { class: 'piccolo', text: '"Articoli" = quanti articoli con prezzo hanno un prezzo anche in quel negozio. ' +
        'Il totale conta solo quelli.' })
    ]));
  }

  // Senza prezzo
  if (r.senzaPrezzo.length) {
    box.appendChild(el('h2', { text: 'Senza prezzo (' + r.senzaPrezzo.length + ')' }));
    var lista = el('div', { class: 'riquadro' });
    r.senzaPrezzo.forEach(function (a) {
      lista.appendChild(el('div', { class: 'riga-conto' }, [
        el('span', { text: (a.qta > 1 ? a.qta + ' × ' : '') + a.nome + (conLista ? ' · ' + nomeLista(a.lista) : '') }),
        el('button', { class: 'btn', type: 'button', 'data-id': a.id, text: 'Inserisci prezzo' })
      ]));
    });
    box.appendChild(lista);
  }
}

$('conviene').addEventListener('click', function (e) {
  var b = e.target.closest('button[data-id]');
  if (b) apriScheda(b.getAttribute('data-id'), true);
});

// ---------------------------------------------------------------------------
// Supermercati
// ---------------------------------------------------------------------------
function linkMappa(n) {
  return 'https://www.google.com/maps/search/?api=1&query=' +
    encodeURIComponent(n.nome + ' ' + (n.indirizzo || '') + ' Messina');
}

function disegnaNegozi() {
  var ul = $('lista-negozi');
  ul.textContent = '';
  S.negozi.forEach(function (n) {
    ul.appendChild(el('li', { class: 'riga negozio', 'data-id': n.id }, [
      el('div', { class: 'info' }, [
        el('span', { class: 'nome', text: n.nome }),
        el('span', { class: 'piccolo', text: [n.indirizzo, n.distanza].filter(Boolean).join(' · ') })
      ]),
      el('a', { class: 'btn', href: linkMappa(n), target: '_blank', rel: 'noopener', text: 'Mappa' }),
      el('button', { class: 'btn pericolo', type: 'button', 'data-azione': 'togli', text: 'Togli' })
    ]));
  });
}

$('lista-negozi').addEventListener('click', function (e) {
  var b = e.target.closest('[data-azione="togli"]');
  if (!b) return;
  var id = b.closest('[data-id]').getAttribute('data-id');
  doppioTocco(b, 'Sicuro?', function () {
    deleteDoc(doc(col('negozi'), id)).catch(errSalvataggio);
  });
});

$('form-negozio').addEventListener('submit', function (e) {
  e.preventDefault();
  var nome = $('in-negozio-nome').value.trim();
  if (!nome) return;
  var dist = $('in-negozio-distanza').value.trim();
  var gia = S.negozi.filter(function (n) { return normalizza(n.nome) === normalizza(nome); })[0];
  if (gia) { toast(gia.nome + ' c\'è già'); return; }
  setDoc(doc(col('negozi')), {
    nome: nome, indirizzo: $('in-negozio-indirizzo').value.trim(), distanza: dist,
    metri: metri(dist), creatoIl: Date.now()
  }).catch(errSalvataggio);
  this.reset();
  toast(nome + ' aggiunto');
});


// ---------------------------------------------------------------------------
// Finestra generica (sopra la pagina, come la scheda articolo)
// ---------------------------------------------------------------------------
function apriFinestra(titolo) {
  $('finestra-titolo').textContent = titolo;
  var corpo = $('finestra-corpo');
  corpo.textContent = '';
  $('velo').hidden = false;
  $('finestra').hidden = false;
  $('finestra').scrollTop = 0;
  return corpo;
}
function chiudiFinestra() {
  $('finestra').hidden = true;
  if (!S.schedaId) $('velo').hidden = true;
}
$('finestra-chiudi').addEventListener('click', chiudiFinestra);

// ---------------------------------------------------------------------------
// Codice a barre
// ---------------------------------------------------------------------------
function listaCorrente() {
  return S.vista === 'comune' || S.vista === 'tao' || S.vista === 'enri' ? S.vista : 'comune';
}

function apriScanner() {
  $('scanner').hidden = false;
  $('scanner-codice').value = '';
  $('scanner-stato').textContent = 'Avvio la fotocamera…';
  avviaScanner($('scanner-video'), function (codice) {
    chiudiScanner();
    gestisciCodice(codice);
  }, function (e) {
    $('scanner-stato').textContent = e.message;
  });
  setTimeout(function () {
    if (!$('scanner').hidden && $('scanner-stato').textContent === 'Avvio la fotocamera…') {
      $('scanner-stato').textContent = 'Inquadra il codice a barre dentro il riquadro giallo';
    }
  }, 1500);
}
function chiudiScanner() {
  fermaScanner();
  $('scanner').hidden = true;
}
$('btn-scanner').addEventListener('click', apriScanner);
$('scanner-annulla').addEventListener('click', chiudiScanner);
$('scanner-manuale').addEventListener('submit', function (e) {
  e.preventDefault();
  var c = $('scanner-codice').value.replace(/\s/g, '');
  if (!codiceValido(c)) { toast('Codice non valido: controlla le cifre'); return; }
  chiudiScanner();
  gestisciCodice(c);
});

// Nomi già usati che somigliano al nome proposto (così si condividono i prezzi)
function nomiSimili(testo) {
  var noti = nomiNoti();
  var parole = normalizza(testo).replace(/[^a-z ]+/g, ' ').split(' ').filter(function (p) { return p.length >= 3; });
  return Object.keys(noti).filter(function (n) {
    return n.split(' ').some(function (x) {
      return x.length >= 3 && parole.some(function (y) { return y.indexOf(x) === 0 || x.indexOf(y) === 0; });
    });
  }).sort().slice(0, 6).map(function (n) { return noti[n]; });
}

function gestisciCodice(codice) {
  var lista = listaCorrente();
  var noto = S.codici[codice];
  if (noto && noto.nome) {
    var giaPresente = S.articoli.some(function (a) { return a.lista === lista && a.norm === normalizza(noto.nome) && !a.preso; });
    aggiungi(noto.nome, 1, lista);
    if (!giaPresente) toast(noto.nome + ' aggiunto alla lista ' + nomeLista(lista));
    return;
  }
  var corpo = apriFinestra('Codice ' + codice);
  corpo.appendChild(el('p', { text: 'Cerco il prodotto nell\'archivio Open Food Facts…' }));
  cercaProdotto(codice).then(function (p) {
    confermaCodice(codice, p, lista, null);
  }, function (e) {
    confermaCodice(codice, null, lista, e.message);
  });
}

function confermaCodice(codice, prodotto, lista, problema) {
  if ($('finestra').hidden) return;              // chiusa nel frattempo
  var corpo = apriFinestra('Prodotto nuovo');
  var proposta = prodotto && prodotto.nome ? maiuscolaIniziale(prodotto.nome) : '';
  var info;
  if (prodotto && prodotto.nome) {
    info = 'Trovato: ' + [prodotto.nome, prodotto.marca, prodotto.formato].filter(Boolean).join(' · ');
  } else if (problema) {
    info = 'Non riesco a raggiungere l\'archivio dei prodotti (' + problema + '). Scrivi tu il nome.';
  } else {
    info = 'Questo prodotto non è nell\'archivio. Scrivi tu il nome.';
  }
  var input = el('input', { id: 'nome-codice', maxlength: '60', autocomplete: 'off', value: proposta,
    placeholder: 'es. Latte', autocapitalize: 'sentences' });
  corpo.appendChild(el('p', { class: 'piccolo', text: info }));
  corpo.appendChild(el('label', { class: 'finestra-campo', for: 'nome-codice', text: 'Nome da mettere in lista' }));
  corpo.appendChild(input);
  var simili = nomiSimili(proposta + ' ' + (prodotto ? prodotto.marca : ''));
  if (simili.length) {
    corpo.appendChild(el('p', { class: 'piccolo', text: 'Oppure usa un nome che avete già (così valgono gli stessi prezzi):' }));
    var chips = el('div', { class: 'suggerimenti' });
    simili.forEach(function (n) {
      chips.appendChild(el('button', { type: 'button', 'data-nome': n, text: n }));
    });
    chips.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) input.value = b.getAttribute('data-nome');
    });
    corpo.appendChild(chips);
  }
  var ok = el('button', { class: 'btn primario', type: 'button', text: 'Aggiungi alla lista ' + nomeLista(lista) });
  ok.addEventListener('click', function () {
    var nome = maiuscolaIniziale(input.value);
    if (!normalizza(nome)) { toast('Scrivi un nome'); input.focus(); return; }
    setDoc(doc(col('codici'), codice), {
      nome: nome, norm: normalizza(nome), aggiuntoDa: S.io, creatoIl: Date.now()
    }).catch(errSalvataggio);
    S.codici[codice] = { nome: nome };
    aggiungi(nome, 1, lista);
    chiudiFinestra();
    toast(nome + ' aggiunto. La prossima volta lo riconosco subito.');
  });
  corpo.appendChild(el('div', { class: 'finestra-azioni' }, [ok]));
  if (!proposta) input.focus();
}

// ---------------------------------------------------------------------------
// Foto dello scontrino -> prezzi
// ---------------------------------------------------------------------------
$('in-foto').addEventListener('change', function () {
  var file = this.files && this.files[0];
  this.value = '';
  if (!file) return;
  var corpo = apriFinestra('Scontrino');
  var stato = el('p', { text: 'Preparo la foto…' });
  var barra = el('span');
  corpo.appendChild(stato);
  corpo.appendChild(el('div', { class: 'barra' }, [barra]));
  corpo.appendChild(el('p', { class: 'piccolo', text: 'La foto viene letta qui sul telefono: non viene mandata a nessuno.' }));
  leggiFoto(file, function (testo, pct) {
    stato.textContent = testo + (pct ? ' ' + pct + '%' : '');
    barra.style.width = (pct || 0) + '%';
  }).then(function (testo) {
    if (!$('finestra').hidden) mostraScontrino(testo);
  }, function (e) {
    console.error(e);
    stato.textContent = 'Non sono riuscito a leggere la foto: ' + (e && e.message ? e.message : e);
  });
});

function mostraScontrino(testo) {
  var righe = righeScontrino(testo);
  var noti = nomiNoti();
  var corpo = apriFinestra('Controlla lo scontrino');

  var selNeg = el('select', { id: 'scontrino-negozio' }, [el('option', { value: '', text: '— scegli il supermercato —' })]);
  var trovato = riconosciNegozio(testo, S.negozi);
  S.negozi.forEach(function (n) {
    selNeg.appendChild(el('option', { value: n.id, text: n.nome, selected: n.id === trovato ? 'selected' : null }));
  });
  corpo.appendChild(el('label', { class: 'finestra-campo', for: 'scontrino-negozio', text: 'Supermercato' }));
  corpo.appendChild(selNeg);

  var totale = totaleScontrino(testo);
  var somma = righe.reduce(function (t, r) { return t + r.totale; }, 0);
  if (righe.length && totale !== null) {
    corpo.appendChild(el('p', { class: 'avviso' + (somma === totale ? '' : ' errore'), text: somma === totale
      ? 'La somma delle righe (' + euro(somma) + ') torna con il totale dello scontrino.'
      : 'Attenzione: la somma delle righe lette (' + euro(somma) + ') non torna con il totale dello scontrino (' +
        euro(totale) + '). Qualche prezzo è stato letto male: controllali con lo scontrino in mano.' }));
  }
  if (!righe.length) {
    corpo.appendChild(el('p', { text: 'Non ho trovato righe con un prezzo. Riprova con una foto dritta, ' +
      'da vicino e ben illuminata, con lo scontrino appoggiato su un piano scuro.' }));
  } else {
    corpo.appendChild(el('p', { class: 'piccolo', text: 'Per ogni riga scegli l\'articolo a cui collegarla e controlla ' +
      'il prezzo per confezione. Le righe su "Non salvare" vengono ignorate. I collegamenti li ricordo per la prossima volta.' }));
  }

  var nomiOrdinati = Object.keys(noti).sort(function (a, b) { return noti[a].localeCompare(noti[b], 'it'); });
  var campi = righe.map(function (r, i) {
    var scelto = indovinaArticolo(r.testo, noti, S.alias);
    if (scelto && noti[scelto] === undefined) scelto = null;
    var sel = el('select', { 'aria-label': 'Articolo per la riga ' + r.testo }, [
      el('option', { value: '', text: 'Non salvare' }),
      el('option', { value: '+', text: 'Nuovo: ' + r.nome })
    ]);
    nomiOrdinati.forEach(function (n) {
      sel.appendChild(el('option', { value: n, text: noti[n], selected: n === scelto ? 'selected' : null }));
    });
    var prezzo = el('input', { inputmode: 'decimal', value: euro(r.prezzo).replace(' €', ''),
      'aria-label': 'Prezzo per confezione di ' + r.testo });
    var box = el('div', { class: 'riga-scontrino' + (sel.value ? ' collegata' : '') }, [
      el('span', { class: 'letto', text: r.testo + (r.qta > 1 ? '  (' + r.qta + ' pezzi)' : '') +
        (r.sconto ? '  (con sconto)' : '') }),
      el('div', { class: 'campi' }, [sel, prezzo])
    ]);
    sel.addEventListener('change', function () { box.className = 'riga-scontrino' + (sel.value ? ' collegata' : ''); });
    corpo.appendChild(box);
    return { riga: r, sel: sel, prezzo: prezzo };
  });

  corpo.appendChild(el('details', null, [
    el('summary', { text: 'Testo letto dalla foto' }),
    el('pre', { class: 'testo-letto', text: testo })
  ]));

  if (!righe.length) return;
  var salva = el('button', { class: 'btn primario', type: 'button', text: 'Salva i prezzi' });
  salva.addEventListener('click', function () {
    var neg = selNeg.value;
    if (!neg) { toast('Scegli il supermercato'); selNeg.focus(); return; }
    var daSalvare = [];
    for (var i = 0; i < campi.length; i++) {
      var c = campi[i];
      if (!c.sel.value) continue;
      var cent = centesimiDaTesto(c.prezzo.value);
      if (cent === null) { toast('Prezzo non valido per ' + c.riga.testo); c.prezzo.focus(); return; }
      var nome = c.sel.value === '+' ? c.riga.nome : noti[c.sel.value];
      daSalvare.push({ riga: c.riga, nome: nome, norm: normalizza(nome), cent: cent });
    }
    if (!daSalvare.length) { toast('Nessuna riga collegata a un articolo'); return; }
    var b = writeBatch(db);
    daSalvare.forEach(function (x) {
      var p = {}; p[neg] = x.cent;
      b.set(doc(col('prezzi'), idDaNome(x.norm)),
        { nome: x.nome, norm: x.norm, p: p, aggiornatoIl: Date.now(), aggiornatoDa: S.io }, { merge: true });
      b.set(doc(col('alias'), idDaNome(normalizza(x.riga.testo))),
        { riga: x.riga.testo, norm: x.norm, nome: x.nome, aggiornatoIl: Date.now() });
    });
    b.commit().catch(errSalvataggio);
    var nomeNeg = selNeg.options[selNeg.selectedIndex].text;
    chiudiFinestra();
    toast('Salvati ' + daSalvare.length + ' prezzi per ' + nomeNeg);
  });
  corpo.appendChild(el('div', { class: 'finestra-azioni' }, [salva]));
}

// ---------------------------------------------------------------------------
// Condivisione e backup
// ---------------------------------------------------------------------------
$('btn-copia-link').addEventListener('click', function () {
  var url = linkCasa();
  if (navigator.share) {
    navigator.share({ title: 'Spesa di casa', url: url }).catch(function () { /* annullato */ });
  } else if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(function () { toast('Link copiato'); },
      function () { window.prompt('Copia questo link:', url); });
  } else {
    window.prompt('Copia questo link:', url);
  }
});

$('btn-backup').addEventListener('click', function () {
  var dati = {
    app: 'spesa-di-casa', versione: 1, esportatoIl: new Date().toISOString(),
    articoli: S.grezzi.articoli, prezzi: S.grezzi.prezzi, preferiti: S.grezzi.preferiti, negozi: S.grezzi.negozi,
    codici: S.grezzi.codici, alias: S.grezzi.alias
  };
  var blob = new Blob([JSON.stringify(dati, null, 2)], { type: 'application/json' });
  var url = URL.createObjectURL(blob);
  var a = el('a', { href: url, download: 'spesa-backup-' + new Date().toISOString().slice(0, 10) + '.json' });
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 2000);
});

$('in-ripristina').addEventListener('change', function () {
  var file = this.files && this.files[0];
  var input = this;
  if (!file) return;
  var lettore = new FileReader();
  lettore.onload = function () {
    var dati;
    try { dati = JSON.parse(lettore.result); } catch (e) { dati = null; }
    if (!dati || dati.app !== 'spesa-di-casa') { toast('Questo file non è un backup della spesa'); input.value = ''; return; }
    var tutti = [];
    RACCOLTE.forEach(function (c) {
      (dati[c] || []).forEach(function (g) { if (g && g.id && g.dati) tutti.push([c, g.id, g.dati]); });
    });
    if (!window.confirm('Ripristinare ' + tutti.length + ' elementi dal backup? ' +
      'Gli elementi con lo stesso identificativo verranno sovrascritti, gli altri restano.')) { input.value = ''; return; }
    var lotti = [];
    for (var i = 0; i < tutti.length; i += 400) lotti.push(tutti.slice(i, i + 400));
    Promise.all(lotti.map(function (lotto) {
      var b = writeBatch(db);
      lotto.forEach(function (x) { b.set(doc(col(x[0]), x[1]), x[2]); });
      return b.commit();
    })).then(function () { toast('Backup ripristinato'); }, errSalvataggio);
    input.value = '';
  };
  lettore.readAsText(file);
});

$('btn-esci').addEventListener('click', function () {
  doppioTocco(this, 'Tocca ancora: dovrai rimettere il codice', function () {
    togli(LS.codice);
    location.href = location.pathname;
  });
});

// Via!
aggiornaAvviso();
inizio();
