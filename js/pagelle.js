/* Pagina Pagelle: archivio di tutte le giornate. Dati: data/matches.json (risultati, automatici) + data/pagelle.json (a mano). */
(function () {
  'use strict';
  const FC = window.FC;
  const esc = s => FC.esc(s);
  const $ = (s, r = document) => r.querySelector(s);
  const TOTAL = Number(FC.S.config.totalRounds) || 22;
  const RES = { V: 'Vittoria', N: 'Pareggio', P: 'Sconfitta' };
  const PLACEHOLDER = 'assets/team-placeholder.svg';
  const vote = v => (Math.round(v * 100) / 100).toString().replace('.', ',');
  const hasVote = r => r && r.vote != null && r.vote !== '' && Number.isFinite(Number(r.vote));   // s.v. = senza voto
  const showVote = r => (r.voteLabel ? String(r.voteLabel) : vote(Number(r.vote)));   // 6+ / 6− / 6½ come scritti nel foglio
  const n0 = v => (Number.isFinite(+v) ? +v : 0);
  const logo = src => `<span class="badge"><img class="tlogo" src="${esc(src || PLACEHOLDER)}" alt="" width="80" height="80"></span>`;
  const byRound = new Map();
  let STAFF = [];   // data/staff.json: anche lo staff può avere la pagella

  const roleLabel = r => ({ POR: 'Portiere', CEN: 'Centrale', LAT: 'Laterale', PIV: 'Pivot', UNI: 'Universale' })[r] || r || '';

  function chips(current) {
    $('#pg-rounds').innerHTML = Array.from({ length: TOTAL }, (_, i) => {
      const n = i + 1, m = byRound.get(n);
      const o = m && m.status === 'played' ? FC.outcome(m) : '';
      const has = !!(m && m.pagelle && m.pagelle.length);
      const future = !has && (!m || m.status !== 'played');   // con le pagelle pubblicate la giornata non è "futura", anche se il risultato non è ancora arrivato
      const cls = ['rd', o ? 'o-' + o : '', has ? 'has' : '', future ? 'future' : ''].filter(Boolean).join(' ');
      const label = future ? 'non ancora giocata' : (has ? 'pagelle disponibili' : 'pagelle in arrivo');
      return `<button type="button" class="${cls}" data-r="${n}" aria-pressed="${n === current}" aria-label="Giornata ${n}: ${label}"><b>${n}</b><i>${o || ''}</i></button>`;
    }).join('');
  }

  function head(m, n) {
    if (!m) return `<div class="pg-match soon"><h2>${n}ª giornata</h2><p>Partita non ancora in calendario.</p></div>`;
    const o = FC.outcome(m);
    const played = m.status === 'played';
    const mid = played ? `<div class="pg-score">${n0(m.homeScore)}<span>-</span>${n0(m.awayScore)}</div>` : `<div class="pg-score vs">VS</div>`;
    return `<div class="pg-match">
      <div class="pg-meta"><span>${esc(m.competition || '')} · ${n}ª giornata</span><span>${esc(FC.fmtDate(m.date))}</span></div>
      <div class="pg-teams">
        <div class="pg-team">${logo(m.homeLogo)}<b>${esc(m.home)}</b></div>
        ${mid}
        <div class="pg-team">${logo(m.awayLogo)}<b>${esc(m.away)}</b></div>
      </div>
      ${o ? `<span class="res res-${o}">${RES[o]}</span>` : ''}
      ${!played && !(m.pagelle && m.pagelle.length) ? `<p class="pg-note">Non ancora giocata${m.timeKnown === false ? '' : ': ore ' + esc(FC.fmtTime(m.date))}. Le pagelle arrivano a fine partita.</p>` : ''}
    </div>`;
  }

  function card(r, best) {
    const pl0 = FC.S.players.find(x => x.id === r.playerId);
    const st0 = pl0 ? null : STAFF.find(x => x.id === r.playerId);
    const isStaff = !!st0;
    const p = pl0 || st0 || {};
    const name = p.name || r.name || 'Giocatore';
    const v = hasVote(r) ? Number(r.vote) : NaN;
    const g = n0(r.goals), t = n0(r.tunnels), sv = n0(r.saves), cn = n0(r.conceded);
    const gk = /^(por|portiere)$/i.test(String(p.role || ''));
    return `<article class="pg-card${best ? ' is-best' : ''}">
      <div class="pg-vote ${Number.isFinite(v) ? FC.voteClass(v) : ''}" aria-label="Voto ${Number.isFinite(v) ? esc(showVote(r)) : 'non assegnato'}">${Number.isFinite(v) ? esc(showVote(r)) : 's.v.'}</div>
      <div class="pg-body">
        <div class="pg-top">
          <h3>${p.number != null ? `<span class="pg-n">${esc(p.number)}</span>` : ''}${esc(name)}</h3>
          ${best ? '<img class="pg-best" src="assets/migliore-in-campo.png" alt="Migliore in campo" width="441" height="316">' : ''}
        </div>
        <div class="pg-tags">
          ${r.label ? `<span class="pg-adj">${esc(r.label)}</span>` : ''}
          ${isStaff ? `<span class="pg-role pg-staff">Staff${p.role ? ' · ' + esc(p.role) : ''}</span>` : (p.role ? `<span class="pg-role">${esc(roleLabel(p.role))}</span>` : '')}
        </div>
        ${isStaff ? '' : `<div class="pg-stats">${gk
          ? `<span class="${sv ? 'on' : ''}" title="Parate">🧤 <b>${sv}</b> ${sv === 1 ? 'parata' : 'parate'}</span>
             <span class="${cn ? 'on bad' : ''}" title="Gol subiti">🥅 <b>${cn}</b> ${cn === 1 ? 'gol subito' : 'gol subiti'}</span>`
          : `<span class="${g ? 'on' : ''}" title="Gol fatti">⚽ <b>${g}</b> gol</span>
             <span class="${t ? 'on bad' : ''}" title="Tunnel subiti">🕳️ <b>${t}</b> tunnel</span>`}</div>`}
        ${r.comment ? `<p class="pg-comment">“${esc(r.comment)}”</p>` : ''}
      </div>
    </article>`;
  }

  function detail(n) {
    const m = byRound.get(n);
    const list = (m && m.pagelle ? m.pagelle.slice() : []).sort((a, b) => (hasVote(b) ? Number(b.vote) : -1) - (hasVote(a) ? Number(a.vote) : -1));
    let html = head(m, n);
    const ref = m && m.referee;
    const img = m && m.image;
    if (img) {   // sezione facoltativa tra il risultato e il commento della partita
      html += `<figure class="pg-photo" aria-label="Foto della partita"><img src="${esc(img)}" alt="Foto della partita${m.title ? ': ' + esc(m.title) : ''}" loading="lazy" decoding="async"></figure>`;
    }
    if (m && (m.title || m.report || ref)) {
      html += `<section class="pg-story" aria-label="Commento della partita">
        <span class="pg-kicker">Il commento della partita</span>
        ${m.title ? `<h2 class="pg-title">${esc(m.title)}</h2>` : ''}
        ${m.report ? `<p class="pg-report">${esc(m.report)}</p>` : ''}
        ${ref && (ref.vote != null || ref.comment) ? `<div class="pg-ref">
          <span class="pg-ref-ico" aria-hidden="true">🟨</span>
          <span class="pg-ref-lab">Arbitro</span>
          ${ref.vote != null ? `<b class="pg-ref-vote ${FC.voteClass(Number(ref.vote))}" aria-label="Voto all'arbitro ${esc(showVote(ref))}">${esc(showVote(ref))}</b>` : ''}
          ${ref.comment ? `<span class="pg-ref-txt">${esc(ref.comment)}</span>` : ''}
        </div>` : ''}
      </section>`;
    }
    if (list.length) {
      const voted = list.filter(hasVote);
      const avg = voted.length ? voted.reduce((s, r) => s + Number(r.vote), 0) / voted.length : null;
      const isPl = r => FC.S.players.some(x => x.id === r.playerId);
      const votedPl = voted.filter(isPl);
      const top = votedPl.length ? Number(votedPl[0].vote) : null;
      html += `<div class="section-head"><h2>Le pagelle</h2><span class="muted">${avg != null ? 'Media squadra ' + vote(Math.round(avg * 100) / 100) : ''}</span></div>
        <div class="pg-grid">${list.map(r => card(r, top != null && isPl(r) && Number(r.vote) === top && votedPl.filter(x => Number(x.vote) === top).length === 1)).join('')}</div>`;
    } else if (m && m.status === 'played') {
      html += '<p class="empty">Le pagelle di questa partita sono in arrivo. Passa a trovarci dopo il fischio finale!</p>';
    }
    const canComment = window.CM && window.CM.enabled && m && (list.length || m.status === 'played');   // commenti: solo se la community è attiva
    if (canComment) html += `<section class="pg-comments" id="pg-comments" data-round="${n}" aria-label="Commenti dei tifosi"><h3>Commenti dei tifosi</h3><p class="muted">Carico i commenti…</p></section>`;
    $('#pg-detail').innerHTML = html;
    if (canComment) comments(n);
  }

  /* ---------- commenti dei tifosi (approvati da te nel foglio Community) ---------- */
  async function comments(n) {
    const box = $('#pg-comments'); if (!box) return;
    const CM = window.CM, r = await CM.get({ action: 'comments', round: n });
    const now = $('#pg-comments');
    if (!now || now.dataset.round !== String(n)) return;           // nel frattempo l'utente ha cambiato giornata
    const all = r.ok ? r.comments : [], pending = [], SHOW = 8;
    let expanded = false;
    const item = (x, mine, wait) => `<li class="cmt-item${wait ? ' wait' : ''}">${CM.avatar(x.nick)}
      <div class="cmt-body"><header><b>${esc(x.nick)}</b>${mine ? '<span class="cmt-me">Tu</span>' : ''}<time>${wait ? 'ora' : esc(CM.ago(x.date))}</time></header>
      <p>${esc(x.text)}</p>${wait ? '<small>In attesa di approvazione: per ora lo vedi solo tu.</small>' : ''}</div></li>`;
    function paint() {
      const me = CM.nick().trim().toLowerCase(), shown = expanded ? all : all.slice(-SHOW);
      $('#cmt-list').innerHTML = (r.ok ? (all.length || pending.length ? '' : '<li class="cmt-empty">💬<span>Ancora nessun commento: scrivi tu il primo!</span></li>')
        : '<li class="cmt-empty">Qui i commenti non sono disponibili al momento.</li>')
        + (all.length > SHOW && !expanded ? `<li class="cmt-more"><button type="button" class="pr-link" id="cmt-more">Mostra i ${all.length - SHOW} commenti precedenti</button></li>` : '')
        + shown.map(x => item(x, x.nick.trim().toLowerCase() === me)).join('') + pending.map(x => item(x, true, true)).join('');
      const mb = $('#cmt-more'); if (mb) mb.addEventListener('click', () => { expanded = true; paint(); });
    }
    now.innerHTML = `<h3>Commenti dei tifosi ${all.length ? `<span class="cmt-n">${all.length}</span>` : ''}</h3>
      <ul class="cmt-list" id="cmt-list"></ul>
      <form class="cmt-composer" id="cmt-form" autocomplete="off">
        <div id="cmt-who"></div>
        <textarea id="cmt-text" maxlength="400" rows="3" placeholder="Cosa ne pensi di questa partita?" aria-label="Il tuo commento" required></textarea>
        <input class="hp" id="cmt-hp" name="cmt-trap" tabindex="-1" autocomplete="off" aria-hidden="true">
        <div class="cmt-bar" aria-hidden="true"><i id="cmt-fill"></i></div>
        <div class="cmt-foot"><span class="cmt-count" id="cmt-count">400 caratteri</span><button class="btn" type="submit" id="cmt-send">Pubblica il commento</button></div>
        <p class="cm-msg" id="cmt-msg" aria-live="polite"></p>
        <p class="cmt-rules">Rispetta tutti: niente link né insulti. Prima di comparire, ogni commento viene letto e approvato.</p>
      </form>`;
    paint();
    const t0 = Date.now(), who = CM.who($('#cmt-who'), 'Scrivi come'), ta = $('#cmt-text');
    $('#cmt-who').addEventListener('cm:profile', paint);              // dopo «Ho già un codice» il "Tu" si aggiorna
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 260) + 'px';
      const l = ta.value.length; $('#cmt-count').textContent = l ? `${l}/400` : '400 caratteri';
      $('#cmt-count').classList.toggle('warn', l > 360); $('#cmt-fill').style.width = (l / 4) + '%'; $('#cmt-fill').classList.toggle('warn', l > 360); };
    ta.addEventListener('input', grow);
    ta.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') $('#cmt-form').requestSubmit(); });
    $('#cmt-form').addEventListener('submit', async e => {
      e.preventDefault();
      const msg = $('#cmt-msg'), btn = $('#cmt-send'), nick = who.nick(), text = ta.value.trim();
      if (!nick) { msg.className = 'cm-msg bad'; msg.textContent = 'Scegli prima un nickname.'; return; }
      btn.disabled = true; btn.textContent = 'Invio…'; msg.className = 'cm-msg'; msg.textContent = '';
      const res = await CM.post({ action: 'comment', round: n, text, nick, hp: $('#cmt-hp').value, ms: Date.now() - t0, device: CM.device() });
      btn.disabled = false; btn.textContent = 'Pubblica il commento';
      if (res.ok) {
        CM.setNick(nick); who.refresh(); ta.value = ''; grow();
        pending.push({ nick, text }); paint();
        msg.className = 'cm-msg good'; msg.textContent = 'Inviato! Comparirà per tutti appena lo approviamo.';
      } else { msg.className = 'cm-msg bad'; msg.textContent = (res.message || 'Non sono riuscito a inviare il commento.') + (res.detail ? ` (${res.detail})` : ''); }
    });
  }

  // foto che non si carica (link rotto): sparisce senza lasciare un buco
  document.addEventListener('error', e => {
    const t = e.target;
    if (!t || !t.matches || !t.matches('.pg-photo img')) return;
    const fig = t.closest('.pg-photo');
    const src = (t.getAttribute('src') || '').split('?')[0];
    fig.classList.add('pg-photo-missing');
    fig.innerHTML = `<p class="pg-photo-miss">Foto non trovata: <code>${esc(src)}</code>.<br>Carica il file su GitHub in questo percorso (maiuscole e minuscole contano).</p>`;
  }, true);

  async function start() {
    try { STAFF = await FC.getJSON('data/staff.json'); } catch (e) { STAFF = []; }
    FC.S.matches.forEach(m => { if (m.round) byRound.set(m.round, m); });
    const withPag = [...byRound.values()].filter(m => m.pagelle && m.pagelle.length).map(m => m.round);
    const pl = FC.played();
    const fromHash = () => { const r = /^#g(\d+)$/.exec(location.hash); const n = r ? +r[1] : 0; return n >= 1 && n <= TOTAL ? n : 0; };
    let current = fromHash() || (withPag.length ? Math.max(...withPag) : (pl[0] ? pl[0].round : 1));

    $('#pg-sub').textContent = `Stagione ${FC.S.config.season || ''} · ${withPag.length} ${withPag.length === 1 ? 'giornata' : 'giornate'} su ${TOTAL} con le pagelle`;
    const show = (n, scroll) => { current = n; chips(n); detail(n); if (scroll) $('#pg-detail').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    $('#pg-rounds').addEventListener('click', e => {
      const b = e.target.closest('.rd'); if (!b) return;
      const n = +b.dataset.r;
      try { history.replaceState(null, '', '#g' + n); } catch (err) { /* ignora */ }
      show(n, false);
    });
    addEventListener('hashchange', () => { const n = fromHash(); if (n) show(n, false); });
    show(current, false);
  }

  if (FC.ready) start(); else document.addEventListener('fc:ready', start, { once: true });
})();
