/* Community: gioco «Chi è?» — riconosci il giocatore dalla card, su 4 livelli di difficoltà.
   Funziona solo con file del sito: usa le card in assets/giocatori/<id>.webp (o .png, .jpg, .jpeg, o il campo "photo" in players.json).
   Le card hanno il nome scritto dentro: per questo si mostra solo la parte alta (volto), via via meno sfocata. */
(function () {
  'use strict';
  const FC = window.FC;
  const esc = s => FC.esc(s);
  const $ = (s, r = document) => r.querySelector(s);
  const ROLE_NAME = { POR: 'Portiere', CEN: 'Centrale', LAT: 'Laterale', PIV: 'Pivot', UNI: 'Universale' };
  const ALIAS = { portiere: 'POR', centrale: 'CEN', laterale: 'LAT', pivot: 'PIV', universale: 'UNI' };
  const roleOf = p => { const r = String(p.role || '').trim(); return ROLE_NAME[r.toUpperCase()] ? r.toUpperCase() : (ALIAS[r.toLowerCase()] || ''); };

  // quanto è nascosta la foto: blocchi di pixel in larghezza (0 = nitida)
  const STEPS = [6, 12, 28, 0];
  const LEVELS = [
    { key: 'facile',    name: 'Facile',    start: 3, mult: 1, choices: true,  text: 'Volto nitido, 4 nomi tra cui scegliere.' },
    { key: 'medio',     name: 'Medio',     start: 2, mult: 2, choices: true,  text: 'Foto sfocata, 4 nomi tra cui scegliere.' },
    { key: 'difficile', name: 'Difficile', start: 1, mult: 3, choices: false, text: 'Foto a pixel grossi, il nome lo scrivi tu.' },
    { key: 'esperto',   name: 'Esperto',   start: 0, mult: 4, choices: false, text: 'Solo colori e forme: riconosci chi è?' }
  ];
  const ROUNDS = 10, TRIES = 3;

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem('fc-quiz-' + k)) || null; } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('fc-quiz-' + k, JSON.stringify(v)); } catch (e) { /* ignora */ } }
  };
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  let pool = [], everyone = [], root, mode = 'tutti';   // mode: tutti | giocatori | staff
  const isStaff = p => p.kind === 'staff';
  const poolFor = () => pool.filter(x => mode === 'tutti' || (mode === 'staff') === isStaff(x.p));

  function loadImg(src) {
    return new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  }
  async function findPhotos(players) {
    const out = await Promise.all(players.map(async p => {
      const base = 'assets/' + (isStaff(p) ? 'staff' : 'giocatori') + '/' + p.id;
      const cand = p.photo ? [p.photo] : [base + '.webp', base + '.png', base + '.jpg', base + '.jpeg'];
      for (const c of cand) { const im = await loadImg(c); if (im) return { p, img: im }; }
      return null;
    }));
    return out.filter(Boolean);
  }

  /* disegna la card: ritaglio sul volto + pixelazione (step) oppure card intera (reveal) */
  function draw(canvas, img, step, reveal) {
    const W = canvas.width, H = canvas.height, ctx = canvas.getContext('2d');
    const iw = img.naturalWidth, ih = img.naturalHeight;
    ctx.imageSmoothingEnabled = true; ctx.clearRect(0, 0, W, H);
    if (reveal) {                                        // card intera, con il nome
      const s = Math.min(W / iw, H / ih), w = iw * s, h = ih * s;
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h); return;
    }
    let sh = ih * 0.62, sw = sh * W / H;                 // parte alta della card, senza la fascia del nome
    if (sw > iw) { sw = iw; sh = sw * H / W; }
    const sx = (iw - sw) / 2, sy = ih * 0.03;
    const blocks = STEPS[step];
    if (!blocks) { ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H); return; }
    const t = document.createElement('canvas'); t.width = blocks; t.height = Math.max(1, Math.round(blocks * H / W));
    t.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, t.width, t.height);
    ctx.imageSmoothingEnabled = step === 2;              // 28 blocchi: sfocato; 12 e 6: pixel netti
    ctx.drawImage(t, 0, 0, t.width, t.height, 0, 0, W, H);
  }

  /* ---------- schermate ---------- */
  function home() {
    const n = poolFor().length, nS = pool.filter(x => isStaff(x.p)).length, nP = pool.length - nS;
    root.innerHTML = `
      <section class="cm-hero">
        <h1>Chi è?</h1>
        <p>Riconosci giocatori e staff della rosa. Più il livello è alto, meno si vede: ${ROUNDS} domande, ${TRIES} tentativi ciascuna.</p>
        <p class="muted">Ogni errore rende la foto un po' più chiara, ma vale meno punti.</p>
      </section>
      ${n < 1 ? `<div class="card cm-empty"><h3>Mancano le foto</h3>
        <p>Il gioco usa le card in <code>assets/giocatori/</code> e <code>assets/staff/</code>, chiamate come l'<code>id</code> della persona (per esempio <code>p2.png</code> o <code>s1.jpg</code>). Carica almeno una card e riapri la pagina.</p></div>` : `
      ${nS && nP ? `<div class="cm-mode" role="group" aria-label="Chi vuoi indovinare">${[['tutti', 'Tutti'], ['giocatori', 'Giocatori'], ['staff', 'Staff']].map(([k, t]) => `<button type="button" data-mode="${k}" class="${mode === k ? 'on' : ''}" aria-pressed="${mode === k}">${t}</button>`).join('')}</div>` : ''}
      <div class="cm-levels">${LEVELS.map(l => { const b = store.get('best-' + l.key); return `
        <button class="card cm-level" data-level="${l.key}">
          <span class="cm-dots" aria-hidden="true">${LEVELS.map((x, i) => `<i class="${i <= LEVELS.indexOf(l) ? 'on' : ''}"></i>`).join('')}</span>
          <strong>${l.name}</strong><span>${l.text}</span>
          <em>${b ? `Record: ${b.score} punti` : 'Nessun record'}</em></button>`; }).join('')}</div>
      <p class="muted cm-note">${n} ${n === 1 ? 'persona con la card caricata' : 'persone con la card caricata'}${n < 4 ? ': con poche card le domande si ripetono' : ''}.</p>`}`;
    root.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { mode = b.dataset.mode; home(); }));
    root.querySelectorAll('[data-level]').forEach(b => b.addEventListener('click', () => start(LEVELS.find(l => l.key === b.dataset.level))));
  }

  function start(level) {
    let order = [];
    const src = poolFor();
    while (order.length < ROUNDS) order = order.concat(shuffle(src));
    order = order.slice(0, ROUNDS);
    play({ level, order, i: 0, score: 0, ok: 0 });
  }

  function play(g) {
    const { level } = g, cur = g.order[g.i], ans = cur.p;
    let step = level.start, tries = 0, done = false;
    const wrongs = new Set();
    const same = everyone.filter(p => p.id !== ans.id && isStaff(p) === isStaff(ans)), other = everyone.filter(p => p.id !== ans.id && isStaff(p) !== isStaff(ans));
    const options = level.choices ? shuffle([ans].concat(shuffle(same).concat(shuffle(other)).slice(0, 3))) : [];   // nomi dello stesso gruppo, se bastano
    root.innerHTML = `
      <section class="cm-play">
        <button class="cm-back" id="cm-back" type="button">&larr; Livelli</button>
        <div class="cm-bar"><span>Domanda <b>${g.i + 1}</b>/${ROUNDS}</span><span class="cm-lv">${level.name}</span><span>Punti <b id="cm-score">${g.score}</b></span></div>
        <div class="cm-stage"><canvas id="cm-cv" width="360" height="480" role="img" aria-label="Foto da riconoscere"></canvas></div>
        <div class="cm-tries" aria-label="Tentativi rimasti">${Array.from({ length: TRIES }, (_, i) => `<i class="on" data-t="${i}"></i>`).join('')}</div>
        <p class="cm-hint" id="cm-hint" aria-live="polite"></p>
        ${level.choices ? `<div class="cm-opts">${options.map(p => `<button class="cm-opt" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>`
          : `<form class="cm-form" id="cm-form" autocomplete="off"><input id="cm-in" list="cm-names" placeholder="Scrivi nome o cognome" aria-label="Nome del giocatore" autocapitalize="words" required>
             <datalist id="cm-names">${everyone.map(p => `<option value="${esc(p.name)}">`).join('')}</datalist><button class="btn" type="submit">Rispondi</button></form>`}
        <p class="cm-msg" id="cm-msg" aria-live="polite"></p>
        <div class="cm-next" id="cm-next"></div>
      </section>`;
    $('#cm-back').addEventListener('click', () => { if (g.i === 0 && g.score === 0 && !done || window.confirm('Torni alla scelta del livello? La partita in corso andrà persa.')) home(); });
    const cv = $('#cm-cv'), msg = $('#cm-msg'), hint = $('#cm-hint');
    draw(cv, cur.img, step, false);
    const ptsNow = () => (TRIES - tries) * level.mult;
    const updateTries = () => root.querySelectorAll('.cm-tries i').forEach((d, i) => d.classList.toggle('on', i >= tries));
    const match = v => {                                  // nome completo, solo cognome o "cognome nome"
      const a = norm(v); if (!a) return false;
      const full = norm(ans.name), parts = full.split(' ');
      if (a === full || a === parts.slice().reverse().join(' ')) return true;
      const sur = parts[parts.length - 1];
      return a === sur && everyone.filter(p => norm(p.name).split(' ').pop() === sur).length === 1;
    };
    function finish(win) {
      done = true;
      draw(cv, cur.img, 3, true);
      if (win) { const pts = ptsNow(); g.score += pts; g.ok++; msg.className = 'cm-msg good'; msg.textContent = `Esatto! È ${ans.name}. +${pts} punti`; }
      else { msg.className = 'cm-msg bad'; msg.textContent = `Era ${ans.name}${!isStaff(ans) && ans.number != null ? ` (n° ${ans.number})` : ''}.`; }
      $('#cm-score').textContent = g.score;
      root.querySelectorAll('.cm-opt').forEach(b => { b.disabled = true; if (b.dataset.id === ans.id) b.classList.add('right'); });
      const f = $('#cm-form'); if (f) f.querySelectorAll('input,button').forEach(x => { x.disabled = true; });
      const last = g.i + 1 >= ROUNDS;
      $('#cm-next').innerHTML = `<button class="btn" id="cm-go" autofocus>${last ? 'Vedi il risultato' : 'Prossima'}</button>`;
      $('#cm-go').addEventListener('click', () => last ? end(g) : (g.i++, play(g)));
    }
    function wrong() {
      tries++; updateTries();
      if (tries >= TRIES) { finish(false); return; }
      step = Math.min(step + 1, STEPS.length - 1); draw(cv, cur.img, step, false);
      msg.className = 'cm-msg bad'; msg.textContent = 'No, riprova: la foto è più chiara.';
      if (tries === TRIES - 1) { const r = isStaff(ans) ? ans.role : ROLE_NAME[roleOf(ans)]; hint.textContent = `Indizio: ${r || (isStaff(ans) ? 'staff' : 'giocatore')}${!isStaff(ans) && ans.number != null ? `, maglia n° ${ans.number}` : ''}.`; }
    }
    root.querySelectorAll('.cm-opt').forEach(b => b.addEventListener('click', () => {
      if (done || wrongs.has(b.dataset.id)) return;
      if (b.dataset.id === ans.id) return finish(true);
      wrongs.add(b.dataset.id); b.disabled = true; b.classList.add('wrong'); wrong();
    }));
    const form = $('#cm-form');
    if (form) { $('#cm-in').focus({ preventScroll: true });
      form.addEventListener('submit', e => { e.preventDefault(); if (done) return; const v = $('#cm-in').value;
        if (match(v)) finish(true); else { $('#cm-in').value = ''; wrong(); } }); }
  }

  function end(g) {
    const best = store.get('best-' + g.level.key), isRec = !best || g.score > best.score;
    if (isRec) store.set('best-' + g.level.key, { score: g.score, date: new Date().toISOString().slice(0, 10) });
    const max = ROUNDS * TRIES * g.level.mult;
    const share = `Chi è? – Football Tricarico (${g.level.name}): ${g.score}/${max} punti, ${g.ok}/${ROUNDS} giocatori riconosciuti. ${location.origin}${location.pathname}`;
    root.innerHTML = `<section class="cm-end card">
      <h2>${g.ok >= 8 ? 'Sei un vero tifoso!' : g.ok >= 5 ? 'Bel colpo!' : 'Ripassa la rosa…'}</h2>
      <div class="cm-big">${g.score}<small>/${max} punti</small></div>
      <p>${g.ok} giocatori riconosciuti su ${ROUNDS} · livello ${g.level.name}</p>
      ${isRec ? '<p class="cm-rec">Nuovo record!</p>' : `<p class="muted">Il tuo record: ${best.score} punti</p>`}
      <div class="cm-actions"><button class="btn" id="cm-again">Gioca ancora</button><button class="btn alt" id="cm-share">Copia il risultato</button><button class="btn alt" id="cm-home">Cambia livello</button></div>
      <p class="muted" id="cm-copied" aria-live="polite"></p></section>`;
    $('#cm-again').addEventListener('click', () => start(g.level));
    $('#cm-home').addEventListener('click', home);
    $('#cm-share').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(share); $('#cm-copied').textContent = 'Copiato: incollalo dove vuoi.'; }
      catch (e) { $('#cm-copied').textContent = share; }
    });
  }

  async function boot() {
    let st = [];
    try { st = await FC.getJSON('data/staff.json'); } catch (e) { st = []; }
    root = $('#community');
    if (!root) return;
    const pl = (FC.S.players || []).filter(p => p && p.id && p.name && roleOf(p) !== 'STAFF' && String(p.role || '').toLowerCase() !== 'staff');
    const stf = (Array.isArray(st) ? st : []).concat((FC.S.players || []).filter(p => p && String(p.role || '').toLowerCase() === 'staff')).filter(p => p && p.id && p.name).map(p => ({ ...p, kind: 'staff' }));
    const all = pl.concat(stf);
    everyone = all;
    root.innerHTML = '<p class="muted cm-loading">Carico le card…</p>';
    pool = await findPhotos(all);
    home();
  }
  if (FC.ready) boot(); else document.addEventListener('fc:ready', boot, { once: true });
})();
