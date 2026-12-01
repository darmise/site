/* Collegamento del sito con la community (commenti e pronostici): parla con l'App web del foglio "Community".
   L'indirizzo si scrive in data/config.json:  "community": { "apiUrl": "https://script.google.com/macros/s/.../exec" }
   Senza indirizzo la community resta spenta e le pagine funzionano come prima. */
(function () {
  'use strict';
  const FC = window.FC;
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignora */ } }
  };
  const rnd = n => { let s = ''; const a = 'abcdefghijkmnpqrstuvwxyz23456789'; const b = new Uint8Array(n);
    (window.crypto || { getRandomValues: x => x.forEach((_, i) => { x[i] = Math.random() * 256; }) }).getRandomValues(b);
    b.forEach(x => { s += a[x % a.length]; }); return s; };

  const CM = {
    get url() { return ((FC.S.config || {}).community || {}).apiUrl || ''; },
    get enabled() { return !!CM.url; },
    /* codice personale: identifica il tifoso senza password. Si può copiare su un altro dispositivo */
    device() { let d = LS.get('fc-device'); if (!d || !/^[A-Za-z0-9]{12,40}$/.test(d)) { d = rnd(20); LS.set('fc-device', d); } return d; },
    setDevice(d) { LS.set('fc-device', d); },
    nick() { return LS.get('fc-nick') || ''; },
    setNick(n) { LS.set('fc-nick', n); },
    async get(params) {
      const u = CM.url + (CM.url.includes('?') ? '&' : '?') + new URLSearchParams(params).toString();
      return CM._fetch(u, { redirect: 'follow' });
    },
    async post(body) {
      return CM._fetch(CM.url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
    },
    async _fetch(url, opt) {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
      try {
        const r = await fetch(url, Object.assign({ signal: ctl.signal }, opt));
        const j = await r.json();
        return j;
      } catch (e) {
        return { ok: false, error: 'rete', message: 'Non riesco a collegarmi: controlla la connessione e riprova.' };
      } finally { clearTimeout(t); }
    },
    /* "Ho già un codice": ripristina nickname e storico su un altro dispositivo */
    async restore() {
      const code = (window.prompt('Incolla il tuo codice personale (lo trovi nella pagina Community, sezione Profilo):') || '').trim();
      if (!code) return null;
      if (!/^[A-Za-z0-9]{12,40}$/.test(code)) { window.alert('Codice non valido.'); return null; }
      const r = await CM.get({ action: 'me', device: code });
      if (!r.ok || !r.nick) { window.alert('Codice non trovato: controlla di averlo copiato tutto.'); return null; }
      CM.setDevice(code); CM.setNick(r.nick); return r.nick;
    }
  };
  window.CM = CM;
})();
