/* Community > Pronostici: indovina il risultato della prossima gara, classifica dei tifosi. Richiede CM (cm-api.js). */
(function () {
  'use strict';
  const FC = window.FC, CM = window.CM;
  const esc = s => FC.esc(s);
  const $ = (s, r = document) => r.querySelector(s);
  const PLACEHOLDER = 'assets/team-placeholder.svg';
  let timer;

  function tabs() {                                       // Pronostici | Chi è?  (#pronostici / #gioco)
    const bar = $('#cm-tabs'); if (!bar) return;
    const show = name => {
      bar.querySelectorAll('[data-tab]').forEach(b => { const on = b.dataset.tab === name; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
      $('#cm-pron').hidden = name !== 'pronostici'; $('#community').hidden = name !== 'gioco';
      try { history.replaceState(null, '', '#' + name); } catch (e) { /* ignora */ }
    };
    bar.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => show(b.dataset.tab)));
    show(location.hash === '#gioco' ? 'gioco' : 'pronostici');
  }

  const when = m => m.date ? `${FC.fmtDate(m.date)}${m.timeKnown === false ? ', orario da definire' : ' · ore ' + FC.fmtTime(m.date)}` : 'data da definire';
  const left = ms => { if (ms <= 0) return ''; const m = Math.floor(ms / 60000), g = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), mi = m % 60;
    return g ? `${g} g ${h} h` : h ? `${h} h ${mi} min` : `${mi} min`; };
  const team = (n, logo) => `<span class="pr-team"><span class="st-badge"><img class="st-logo" src="${esc(logo || PLACEHOLDER)}" alt="" width="30" height="30"></span><b>${esc(n)}</b></span>`;
  const stepper = (id, v) => `<div class="pr-step"><button type="button" class="pr-b" data-for="${id}" data-d="-1" aria-label="Meno un gol">−</button>
    <input id="${id}" type="number" inputmode="numeric" min="0" max="30" value="${v}" aria-label="Gol"><button type="button" class="pr-b" data-for="${id}" data-d="1" aria-label="Più un gol">+</button></div>`;
  const clamp = v => Math.max(0, Math.min(30, parseInt(v, 10) || 0));

  async function render() {
    const root = $('#cm-pron');
    if (!CM.enabled) { root.innerHTML = '<div class="card cm-empty"><h3>Pronostici in arrivo</h3><p>Tra poco potrai indovinare il risultato della prossima gara e sfidare gli altri tifosi.</p></div>'; return; }
    const m = FC.upcoming()[0] || FC.S.matches.find(x => x.status === 'live');
    root.innerHTML = `<section class="card pr-card" id="pr-card">${m ? '<p class="muted">Carico…</p>' : '<h3>Nessuna partita in programma</h3><p>Il prossimo pronostico si apre appena esce la nuova giornata.</p>'}</section>
      <section class="card pr-board" id="pr-board"><h3>Classifica pronostici</h3><p class="muted">Carico…</p></section>
      <section class="card pr-me" id="pr-me"></section>`;
    profile();
    if (m) match(m);
    board();
  }

  async function match(m) {
    const card = $('#pr-card'), start = m.date ? new Date(m.date).getTime() : null;
    let st = await CM.get({ action: 'prediction', round: m.round, device: CM.device() });
    if (!st.ok) st = { closed: false, mine: null };
    const closed = st.closed || (start && Date.now() >= start) || m.status === 'live';
    const mine = st.mine;
    const head = `<div class="pr-head"><span class="pr-round">Giornata ${esc(m.round)}</span><span>${esc(when(m))}</span></div>`;
    if (closed) {
      const d = st.dist, tot = st.total || 0, pc = k => tot ? Math.round(100 * d[k] / tot) : 0;
      card.innerHTML = `${head}<div class="pr-vs two">${team(m.home, m.homeLogo)}<span class="pr-x">VS</span>${team(m.away, m.awayLogo)}</div>
        <p class="pr-closed"><b>Pronostici chiusi.</b> ${mine ? `Il tuo: <b>${mine.home} – ${mine.away}</b>.` : 'Non hai fatto il pronostico per questa gara.'}</p>
        ${d ? `<div class="pr-dist" aria-label="Cosa pensano i tifosi"><p class="muted">${tot} ${tot === 1 ? 'tifoso ha' : 'tifosi hanno'} pronosticato. Il più scelto: <b>${st.top.home} – ${st.top.away}</b></p>
          <div class="pr-bars"><span style="flex:${pc('home') || 0.001}" class="b1">${pc('home')}%</span><span style="flex:${pc('draw') || 0.001}" class="bx">${pc('draw')}%</span><span style="flex:${pc('away') || 0.001}" class="b2">${pc('away')}%</span></div>
          <div class="pr-bl"><span>${esc(m.home)}</span><span>Pareggio</span><span>${esc(m.away)}</span></div></div>` : ''}`;
      return;
    }
    card.innerHTML = `${head}<form id="pr-form" autocomplete="off">
      <div class="pr-vs">${team(m.home, m.homeLogo)}${stepper('pr-h', mine ? mine.home : 0)}<span class="pr-x">–</span>${stepper('pr-a', mine ? mine.away : 0)}${team(m.away, m.awayLogo)}</div>
      <div id="pr-who" class="pr-who"></div>
      <button class="btn" type="submit" id="pr-send">${mine ? 'Aggiorna il pronostico' : 'Invia il pronostico'}</button>
      <p class="pr-lock muted" id="pr-lock"></p><p class="cm-msg" id="pr-msg" aria-live="polite"></p></form>
      <p class="muted pr-rules">Risultato esatto 3 punti, solo vittoria/pareggio/sconfitta giusti 1 punto.</p>`;
    const lock = () => { const l = start ? left(start - Date.now()) : ''; $('#pr-lock').textContent = start ? (l ? `Chiude tra ${l}, al fischio d'inizio. Fino ad allora puoi cambiarlo.` : '') : ''; if (start && !l) match(m); };
    const who = CM.who($('#pr-who'), 'Pronostico di');
    $('#pr-who').addEventListener('cm:profile', () => { profile(); match(m); board(); });
    lock(); clearInterval(timer); timer = setInterval(lock, 30000);
    card.querySelectorAll('.pr-b').forEach(b => b.addEventListener('click', () => { const i = $('#' + b.dataset.for); i.value = clamp(+i.value + +b.dataset.d); }));
    $('#pr-form').addEventListener('submit', async e => {
      e.preventDefault();
      const msg = $('#pr-msg'), btn = $('#pr-send'), nick = who.nick();
      if (!nick) { msg.className = 'cm-msg bad'; msg.textContent = 'Scegli prima un nickname.'; return; }
      btn.disabled = true; msg.className = 'cm-msg'; msg.textContent = 'Invio…';
      const r = await CM.post({ action: 'predict', round: m.round, home: clamp($('#pr-h').value), away: clamp($('#pr-a').value), nick, device: CM.device() });
      btn.disabled = false;
      if (r.ok) { CM.setNick(nick); who.refresh(); msg.className = 'cm-msg good'; msg.textContent = `Pronostico salvato: ${m.home} ${r.mine.home} – ${r.mine.away} ${m.away}.`; btn.textContent = 'Aggiorna il pronostico'; profile(); board(); }
      else { msg.className = 'cm-msg bad'; msg.textContent = (r.message || 'Non sono riuscito a salvare.') + (r.detail ? ` (${r.detail})` : ''); }
    });
  }

  async function board() {
    const el = $('#pr-board'); if (!el) return;
    const r = await CM.get({ action: 'leaderboard' }), me = CM.nick().trim().toLowerCase();
    if (!r.ok) { el.innerHTML = '<h3>Classifica pronostici</h3><p class="muted">Non disponibile al momento.</p>'; return; }
    el.innerHTML = `<h3>Classifica pronostici</h3>${r.rows.length ? `<div class="st-scroll"><table class="st-table pr-table"><thead><tr><th class="c-pos">#</th><th class="c-team">Tifoso</th><th>Punti</th><th class="opt" title="Risultati esatti">Esatti</th><th>Giocate</th></tr></thead><tbody>
      ${r.rows.map(x => `<tr class="${x.nick.toLowerCase() === me ? 'me' : ''}"><td class="c-pos"><span class="st-pos">${x.pos}</span></td><td class="c-team"><span class="st-name">${esc(x.nick)}</span></td><td><b class="st-pts">${x.points}</b></td><td class="opt">${x.exact}</td><td>${x.played}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">Ancora nessun punto: la classifica parte dopo la prima partita pronosticata.</p>'}`;
  }

  function profile() {
    const el = $('#pr-me'); if (!el) return;
    const n = CM.nick();
    el.innerHTML = `<h3>Il tuo profilo</h3>
      <div class="pf-top">${CM.avatar(n, 'big')}<div class="pf-id"><b>${n ? esc(n) : 'Ancora nessun nickname'}</b>
        <span class="muted">${n ? 'Così ti vedono gli altri tifosi' : 'Lo scegli al primo pronostico o commento'}</span></div>
        ${n ? '<button type="button" class="btn alt pr-small" id="pf-rename">Cambia nickname</button>' : ''}</div>
      <form class="pf-rename" id="pf-form" hidden><input id="pf-nick" maxlength="20" aria-label="Nuovo nickname" value="${esc(n)}" required><button class="btn pr-small" type="submit">Salva</button><button type="button" class="btn alt pr-small" id="pf-cancel">Annulla</button><p class="cm-msg" id="pf-msg" aria-live="polite"></p></form>
      <div class="pf-code"><div class="pf-label"><b>Codice personale</b><span class="muted">È la tua chiave: nessuna password. Conservalo per ritrovare nickname e punti se cambi telefono o browser.</span></div>
        <div class="pf-chip"><code id="pr-code" class="pr-code" aria-label="Codice personale nascosto">••••••••••••••••••••</code>
          <button type="button" class="pf-ic" id="pr-show" aria-label="Mostra il codice" title="Mostra">👁</button>
          <button type="button" class="pf-ic" id="pr-copy" aria-label="Copia il codice" title="Copia">⧉</button></div>
        <p class="pf-note muted" id="pf-note" aria-live="polite"></p></div>
      <div class="pf-restore"><span>Sei già iscritto su un altro dispositivo?</span><button type="button" class="btn alt pr-small" id="pr-rest">Inserisci il tuo codice</button></div>`;
    let shown = false;
    $('#pr-show').addEventListener('click', () => { shown = !shown; $('#pr-code').textContent = shown ? CM.device() : '••••••••••••••••••••'; $('#pr-show').setAttribute('aria-label', shown ? 'Nascondi il codice' : 'Mostra il codice'); $('#pr-show').classList.toggle('on', shown); });
    $('#pr-copy').addEventListener('click', async () => {
      const note = $('#pf-note');
      try { await navigator.clipboard.writeText(CM.device()); note.textContent = 'Codice copiato: incollalo in un posto sicuro.'; }
      catch (e) { shown = true; $('#pr-code').textContent = CM.device(); note.textContent = 'Non riesco a copiare da solo: seleziona il codice e copialo.'; }
    });
    $('#pr-rest').addEventListener('click', async () => { if (await CM.restore()) render(); });
    const rn = $('#pf-rename');
    if (rn) {
      const f = $('#pf-form');
      rn.addEventListener('click', () => { f.hidden = false; rn.hidden = true; $('#pf-nick').focus(); $('#pf-nick').select(); });
      $('#pf-cancel').addEventListener('click', () => { f.hidden = true; rn.hidden = false; $('#pf-msg').textContent = ''; });
      f.addEventListener('submit', async e => {
        e.preventDefault(); const msg = $('#pf-msg'), nick = $('#pf-nick').value.trim();
        msg.className = 'cm-msg'; msg.textContent = 'Salvo…';
        const r = await CM.post({ action: 'register', nick, device: CM.device() });
        if (r.ok) { CM.setNick(r.nick); render(); } else { msg.className = 'cm-msg bad'; msg.textContent = r.message || 'Non sono riuscito a cambiarlo.'; }
      });
    }
  }

  function start() { tabs(); render(); }
  if (FC.ready) start(); else document.addEventListener('fc:ready', start, { once: true });
})();
