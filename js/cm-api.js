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
    /* ---------- pezzi grafici condivisi ---------- */
    esc: s => FC.esc(s),
    avatar(nick, size) {                        // cerchio con le iniziali, colore fisso per ogni nickname
      const n = String(nick || '').trim();
      let h = 0; for (const ch of n.toLowerCase()) h = (h * 31 + ch.codePointAt(0)) % 360;
      const ini = n ? n.split(/\s+/).slice(0, 2).map(w => Array.from(w)[0]).join('').toUpperCase() : '?';
      return `<span class="cm-av${size ? ' ' + size : ''}${n ? '' : ' none'}" style="--h:${h}" aria-hidden="true">${FC.esc(ini)}</span>`;
    },
    ago(s) {
      const d = new Date(s); if (isNaN(d)) return '';
      const m = Math.floor((Date.now() - d.getTime()) / 60000);
      if (m < 1) return 'adesso'; if (m < 60) return `${m} min fa`;
      if (m < 1440) return `${Math.floor(m / 60)} ${Math.floor(m / 60) === 1 ? 'ora' : 'ore'} fa`;
      if (m < 10080) return `${Math.floor(m / 1440)} g fa`;
      return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
    },
    /* riga «Scrivi come …»: mostra il nickname salvato oppure il campo per sceglierlo. ritorna { nick(), refresh() } */
    who(host, label) {
      let editing = !CM.nick(), inp = null;
      const self = {
        nick: () => (editing && inp ? inp.value.trim() : CM.nick()),
        refresh() { editing = !CM.nick(); draw(); }
      };
      function draw() {
        const n = CM.nick();
        if (!editing) {
          host.innerHTML = `<div class="who">${CM.avatar(n)}<span class="who-t">${FC.esc(label || 'Scrivi come')} <b>${FC.esc(n)}</b></span>
            <button type="button" class="pr-link" data-a="change">Cambia</button></div>`;
          inp = null;
        } else {
          host.innerHTML = `<div class="who who-edit">${CM.avatar(n || '')}<input maxlength="20" placeholder="Scegli un nickname (3–20 caratteri)" aria-label="Il tuo nickname" autocomplete="off" value="${FC.esc(n)}" required>
            <span class="who-links">${n ? '<button type="button" class="pr-link" data-a="cancel">Annulla</button>' : ''}<button type="button" class="pr-link" data-a="code">Ho già un codice</button></span></div>`;
          inp = host.querySelector('input');
        }
      }
      host.addEventListener('click', async e => {
        const a = e.target.closest('[data-a]'); if (!a) return;
        if (a.dataset.a === 'change') { editing = true; draw(); inp.focus(); inp.select(); }
        else if (a.dataset.a === 'cancel') { editing = false; draw(); }
        else if (a.dataset.a === 'code') { const nk = await CM.restore(); if (nk) { editing = false; draw(); host.dispatchEvent(new CustomEvent('cm:profile', { bubbles: true })); } }
      });
      draw(); return self;
    },
    /* "Ho già un codice": finestra per ritrovare nickname e punti su un altro dispositivo. Ritorna il nickname o null */
    restore() {
      return new Promise(resolve => {
        if (typeof HTMLDialogElement === 'undefined') {                         // browser molto vecchi: finestra semplice
          const code = (window.prompt('Incolla il tuo codice personale:') || '').trim();
          return resolve(code ? CM._applyCode(code).then(r => (r.ok ? r.nick : (window.alert(r.message), null))) : null);
        }
        const dlg = document.createElement('dialog');
        dlg.className = 'cm-modal';
        dlg.innerHTML = `<form method="dialog" class="cm-mform" autocomplete="off">
          <h3>Ritrova il tuo profilo</h3>
          <p>Incolla qui il <b>codice personale</b> che hai salvato. Lo trovi nella pagina Community, nella sezione «Il tuo profilo», sul dispositivo che usavi prima.</p>
          <label for="cm-code">Codice personale</label>
          <div class="cm-mrow"><input id="cm-code" class="cm-code-in" maxlength="40" spellcheck="false" autocapitalize="off" autocorrect="off" placeholder="es. k3m9x2q7w5p8r4t6y2n9">
            <button type="button" class="btn alt" id="cm-paste">Incolla</button></div>
          <p class="cm-mmsg" id="cm-mmsg" role="alert"></p>
          <div class="cm-mact"><button type="button" class="btn alt" id="cm-cancel" value="cancel">Annulla</button><button type="submit" class="btn" id="cm-ok">Ritrova</button></div></form>`;
        document.body.appendChild(dlg);
        const $ = s => dlg.querySelector(s);
        let done = false;
        const close = v => { if (done) return; done = true; try { dlg.close(); } catch (e) { /* ignora */ } dlg.remove(); resolve(v); };
        $('#cm-cancel').addEventListener('click', () => close(null));
        dlg.addEventListener('cancel', e => { e.preventDefault(); close(null); });             // tasto Esc
        dlg.addEventListener('click', e => { if (e.target === dlg) close(null); });             // clic fuori dalla finestra
        if (navigator.clipboard && navigator.clipboard.readText) $('#cm-paste').addEventListener('click', async () => {
          try { $('#cm-code').value = (await navigator.clipboard.readText()).trim(); $('#cm-code').focus(); } catch (e) { $('#cm-mmsg').textContent = 'Non posso leggere gli appunti: incolla con Ctrl+V.'; }
        }); else $('#cm-paste').remove();
        $('form', dlg).addEventListener('submit', async e => {
          e.preventDefault();
          const msg = $('#cm-mmsg'), ok = $('#cm-ok'), code = $('#cm-code').value.trim();
          if (!code) { msg.textContent = 'Incolla il codice.'; return; }
          ok.disabled = true; msg.className = 'cm-mmsg'; msg.textContent = 'Cerco…';
          const r = await CM._applyCode(code);
          ok.disabled = false;
          if (r.ok) { msg.className = 'cm-mmsg good'; msg.textContent = `Bentornato, ${r.nick}!`; setTimeout(() => close(r.nick), 900); }
          else { msg.className = 'cm-mmsg bad'; msg.textContent = r.message; }
        });
        dlg.showModal(); $('#cm-code').focus();
      });
    },
    async _applyCode(code) {
      if (!/^[A-Za-z0-9]{12,40}$/.test(code)) return { ok: false, message: 'Il codice non è valido: deve avere solo lettere e numeri (circa 20 caratteri).' };
      const r = await CM.get({ action: 'me', device: code });
      if (!r.ok) return { ok: false, message: r.message || 'Non riesco a controllare il codice, riprova.' };
      if (!r.nick) return { ok: false, message: 'Codice non trovato: controlla di averlo copiato tutto.' };
      CM.setDevice(code); CM.setNick(r.nick); return { ok: true, nick: r.nick };
    }
  };
  window.CM = CM;
})();
