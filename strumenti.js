// strumenti.js — fotocamera per i codici a barre e lettura del testo dalle foto.
// Le librerie (cartella vendor/) si scaricano solo la prima volta che servono.

var caricati = {};
function caricaScript(src) {
  if (!caricati[src]) {
    caricati[src] = new Promise(function (ok, ko) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { ok(); };
      s.onerror = function () { delete caricati[src]; ko(new Error('Non riesco a scaricare ' + src)); };
      document.head.appendChild(s);
    });
  }
  return caricati[src];
}
function assoluto(percorso) { return new URL(percorso, location.href).href; }

// ---------------------------------------------------------------------------
// Codice a barre
// ---------------------------------------------------------------------------
var lettore = null;

// Avvia la fotocamera nel <video> e chiama trovato(codice) alla prima lettura.
export function avviaScanner(video, trovato, errore) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    errore(new Error('Questo browser non può usare la fotocamera. Scrivi il codice a mano.'));
    return;
  }
  caricaScript('vendor/zxing/zxing.min.js').then(function () {
    var Z = window.ZXing;
    var hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
      Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E
    ]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    lettore = new Z.BrowserMultiFormatReader(hints, 200);
    var fatto = false;
    return lettore.decodeFromConstraints(
      { audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } },
      video,
      function (risultato) {
        if (risultato && !fatto) {
          fatto = true;
          fermaScanner();
          trovato(risultato.getText());
        }
      }
    );
  }).catch(function (e) {
    fermaScanner();
    var msg = e && e.name === 'NotAllowedError'
      ? 'Non hai dato il permesso per la fotocamera. Puoi scrivere il codice a mano.'
      : (e && e.message) || 'Fotocamera non disponibile';
    errore(new Error(msg));
  });
}

export function fermaScanner() {
  if (lettore) { try { lettore.reset(); } catch (e) { /* già fermo */ } lettore = null; }
}

// Cerca il nome del prodotto nell'archivio libero Open Food Facts.
// Ritorna { nome, marca, formato } oppure null se non lo conosce.
export function cercaProdotto(codice) {
  var url = 'https://world.openfoodfacts.org/api/v2/product/' + encodeURIComponent(codice) +
    '.json?fields=product_name,product_name_it,generic_name_it,brands,quantity';
  var timeout = new Promise(function (_, ko) { setTimeout(function () { ko(new Error('tempo scaduto')); }, 8000); });
  return Promise.race([fetch(url), timeout]).then(function (r) {
    if (r.status === 404) return { status: 0 };
    if (!r.ok) throw new Error('Archivio prodotti non raggiungibile');
    return r.json();
  }).then(function (j) {
    if (!j || j.status !== 1 || !j.product) return null;
    var p = j.product;
    var nome = (p.product_name_it || p.product_name || p.generic_name_it || '').trim();
    return {
      nome: nome,
      marca: String(p.brands || '').split(',')[0].trim(),
      formato: String(p.quantity || '').trim()
    };
  });
}

// ---------------------------------------------------------------------------
// Lettura del testo dalla foto dello scontrino (Tesseract, tutto sul telefono)
// ---------------------------------------------------------------------------
var lavoratore = null;

function preparaImmagine(file) {
  return new Promise(function (ok, ko) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      // Rimpicciolisce le foto grandi (più veloce e meno memoria) e le passa in grigio
      var max = 1800;
      var scala = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      var w = Math.round(img.naturalWidth * scala), h = Math.round(img.naturalHeight * scala);
      var c = document.createElement('canvas');
      c.width = w; c.height = h;
      var ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      var dati = ctx.getImageData(0, 0, w, h), d = dati.data;
      var min = 255, mas = 0, i, g;
      for (i = 0; i < d.length; i += 4) {
        g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        d[i] = g;
        if (g < min) min = g;
        if (g > mas) mas = g;
      }
      var amp = Math.max(1, mas - min);
      for (i = 0; i < d.length; i += 4) {          // aumenta il contrasto (carta termica sbiadita)
        g = (d[i] - min) * 255 / amp;
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      ctx.putImageData(dati, 0, 0);
      URL.revokeObjectURL(url);
      ok(c);
    };
    img.onerror = function () { URL.revokeObjectURL(url); ko(new Error('Non riesco ad aprire la foto')); };
    img.src = url;
  });
}

// progresso(testo, percentuale)
export function leggiFoto(file, progresso) {
  progresso('Preparo la foto…', 0);
  return caricaScript('vendor/tesseract/tesseract.min.js').then(function () {
    if (lavoratore) return lavoratore;
    progresso('Scarico il lettore (solo la prima volta, circa 6 MB)…', 0);
    lavoratore = window.Tesseract.createWorker('ita', 1, {
      workerPath: assoluto('vendor/tesseract/worker.min.js'),
      corePath: assoluto('vendor/tesseract/'),
      langPath: assoluto('vendor/tesseract'),
      logger: function (m) {
        if (m.status === 'recognizing text') progresso('Leggo lo scontrino…', Math.round(m.progress * 100));
        else if (m.status && m.status.indexOf('loading') === 0) progresso('Preparo il lettore…', Math.round((m.progress || 0) * 100));
      }
    }).then(function (w) {
      return w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }).then(function () { return w; });
    });
    lavoratore.catch(function () { lavoratore = null; });
    return lavoratore;
  }).then(function (w) {
    return preparaImmagine(file).then(function (canvas) { return w.recognize(canvas); });
  }).then(function (r) {
    return r.data.text;
  });
}
