/* Mythwright client. Vanilla JS, no build step. Server holds all authoritative
   state; we render the filtered view it sends and emit the player's intents. */
(() => {
  const socket = io();

  // ---- identity (device token + remembered name) ----
  function uid() { return 'pl_' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2); }
  let PID = localStorage.getItem('mw_pid');
  if (!PID) { PID = uid(); localStorage.setItem('mw_pid', PID); }
  let myName = localStorage.getItem('mw_name') || '';

  // ---- local view state ----
  let meta = { archetypes: [], adventures: [], gmMode: 'demo', model: '' };
  let state = null;          // latest server state once in a campaign
  let joinedCode = null;     // set after create/join, used to rebind on reconnect
  let preScreen = 'home';    // 'home' | 'create' before we have server state
  let mountedScreen = null;  // which screen DOM is currently mounted
  let lastLogId = 0;         // for incremental feed rendering
  let composerTab = 'do';

  const $ = (sel, root = document) => root.querySelector(sel);
  const screenEl = $('#screen');

  // ---- tiny DOM helper (text is always set via textContent — XSS-safe) ----
  function el(tag, attrs = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (v === true) n.setAttribute(k, '');
      else if (v !== false && v != null) n.setAttribute(k, v);
    }
    for (const c of children) { if (c == null) continue; n.append(c.nodeType ? c : document.createTextNode(String(c))); }
    return n;
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ===================================================================== meta
  fetch('/api/meta').then((r) => r.json()).then((m) => { meta = m; if (!state) render(); }).catch(() => {});

  // ============================================================ socket events
  socket.on('connect', () => {
    // Rebind this (possibly new) socket to our campaign after a reconnect.
    if (joinedCode) socket.emit('join_campaign', { code: joinedCode, name: myName, pid: PID }, () => {});
  });
  socket.on('state', (s) => {
    const switching = !state || state.phase !== s.phase;
    state = s;
    render(switching);
  });
  socket.on('error_msg', (m) => toast(m));
  socket.on('reaction', ({ from, emoji }) => floatReaction(emoji));

  // ============================================================ render router
  function render(forceRemount = false) {
    if (!state) { renderPreScreen(); return; }
    if (state.phase === 'lobby') { mountedScreen = 'lobby'; renderLobby(); return; }
    // playing or ended -> game table
    if (mountedScreen !== 'game' || forceRemount) { mountGame(); mountedScreen = 'game'; }
    updateGame();
  }

  function setScreen(node) { screenEl.replaceChildren(node); }

  // ===================================================================== HOME
  function renderPreScreen() {
    mountedScreen = preScreen;
    if (preScreen === 'create') return renderCreate();
    renderHome();
  }

  function gmBadge() {
    const live = meta.gmMode === 'live';
    return el('div', { class: 'gm-badge ' + (live ? 'live' : 'demo') },
      el('span', { class: 'dot' }),
      live ? `Live Game Master · ${meta.model || 'Claude'}` : 'Demo GM — add an API key for the real one');
  }

  function renderHome() {
    const nameInput = el('input', { type: 'text', maxlength: '24', placeholder: 'Your name', value: myName });
    nameInput.addEventListener('input', () => { myName = nameInput.value.trim(); localStorage.setItem('mw_name', myName); });

    const codeInput = el('input', { type: 'text', maxlength: '4', placeholder: 'CODE', style: 'text-transform:uppercase;letter-spacing:0.2em;font-family:Cinzel' });

    const host = el('button', { class: 'btn full', onclick: () => {
      if (!myName) return toast('Enter your name first.');
      preScreen = 'create'; renderPreScreen();
    } }, '⚔️  Host a new campaign');

    const join = el('button', { class: 'btn ghost full', onclick: () => {
      if (!myName) return toast('Enter your name first.');
      const code = codeInput.value.toUpperCase().trim();
      if (code.length < 4) return toast('Enter the 4-letter code.');
      socket.emit('join_campaign', { code, name: myName, pid: PID }, (res) => {
        if (res && res.ok) { joinedCode = res.code; } else { toast((res && res.error) || 'Could not join.'); }
      });
    } }, 'Join the party');

    const card = el('div', { class: 'card stack' },
      el('label', { class: 'field' }, 'Adventurer name'),
      nameInput,
      el('div', { style: 'height:6px' }),
      host,
      el('div', { class: 'divider' }, 'or'),
      el('label', { class: 'field' }, 'Have a code from a friend?'),
      el('div', { class: 'row' }, codeInput, join),
    );

    const node = el('div', { class: 'center-screen' },
      el('div', { class: 'wrap' },
        el('div', { class: 'brand' },
          el('div', { class: 'logo' }, '🐉'),
          el('h1', {}, 'Mythwright'),
          el('div', { class: 'tag' }, 'Gather your friends. Claude is your Dungeon Master.'),
          gmBadge(),
        ),
        el('div', { style: 'height:22px' }),
        card,
        el('div', { style: 'text-align:center;margin-top:18px' },
          el('a', { href: '#', onclick: (e) => { e.preventDefault(); openHowto(); } }, 'How does this work?')),
      ));
    setScreen(node);
  }

  // =================================================================== CREATE
  let createSel = null, createPremise = '';
  function renderCreate() {
    const cards = meta.adventures.map((a) => {
      const c = el('button', { class: 'choice' + (createSel === a.id ? ' selected' : ''), onclick: () => { createSel = a.id; renderCreate(); } },
        el('div', { class: 'ttl' }, el('span', {}, a.emoji || '📜'), a.title),
        el('div', { class: 'sub' }, a.tagline));
      return c;
    });

    let premiseField = null;
    if (createSel === 'custom') {
      const ta = el('textarea', { maxlength: '600', placeholder: 'e.g. "A heist to steal a dragon\'s egg from a floating sky-castle." The GM builds the rest.' });
      ta.value = createPremise;
      ta.addEventListener('input', () => { createPremise = ta.value; });
      premiseField = el('div', {}, el('label', { class: 'field' }, 'Your premise (optional)'), ta);
    }

    const go = el('button', { class: 'btn full', disabled: !createSel, onclick: () => {
      if (!createSel) return;
      socket.emit('create_campaign', { name: myName, pid: PID, adventure: createSel, customPremise: createPremise }, (res) => {
        if (res && res.ok) { joinedCode = res.code; } else { toast((res && res.error) || 'Could not create.'); }
      });
    } }, 'Create campaign →');

    const node = el('div', { class: 'wrap stack' },
      el('div', { class: 'spread' },
        el('button', { class: 'iconbtn', onclick: () => { preScreen = 'home'; renderPreScreen(); } }, '←'),
        el('h2', { style: 'margin:0;color:var(--accent)' }, 'Choose an adventure'),
        el('span', {})),
      el('p', { class: 'muted', style: 'margin:0' }, 'The Game Master will run it for your whole party.'),
      el('div', { class: 'choices' }, ...cards),
      premiseField,
      el('div', { style: 'height:4px' }),
      go,
    );
    setScreen(node);
  }

  // ==================================================================== LOBBY
  function renderLobby() {
    const you = state.you;
    const isHost = state.isHost;

    // share code
    const codeBox = el('div', { class: 'card codebox stack' },
      el('div', { class: 'muted', style: 'font-family:Cinzel;font-size:13px' }, 'SHARE THIS CODE'),
      el('div', { class: 'code' }, state.code),
      el('button', { class: 'btn ghost sm', onclick: () => copyInvite() }, '📋 Copy invite link'));

    // roster
    const members = [];
    for (const p of state.party) {
      members.push(el('div', { class: 'member' },
        el('span', { class: 'av' }, p.emoji),
        el('span', { class: 'who' }, p.name),
        el('span', { class: 'muted', style: 'font-size:13px' }, `the ${p.archetypeName}`),
        p.isHost ? el('span', { class: 'tag-host' }, '★ host') : null,
        !p.connected ? el('span', { class: 'offline', style: 'font-size:12px' }, '· away') : null));
    }
    for (const p of state.pending) {
      members.push(el('div', { class: 'member pending' },
        el('span', { class: 'av' }, '🕯️'),
        el('span', { class: 'who' }, p.playerName || 'A traveler'),
        el('span', { class: 'muted', style: 'font-size:13px' }, 'choosing a hero…'),
        p.isHost ? el('span', { class: 'tag-host' }, '★ host') : null));
    }
    const rosterCard = el('div', { class: 'card stack' },
      el('div', { class: 'spread' }, el('h3', { style: 'margin:0' }, '🛡️ The Party'), el('span', { class: 'muted', style: 'font-size:13px' }, `${state.party.length}/6`)),
      el('div', { class: 'roster' }, ...members));

    // character creation OR waiting
    let actionCard;
    if (!you) {
      actionCard = renderClassPicker();
    } else {
      const heroLine = el('div', { class: 'card stack' },
        el('div', { class: 'row' }, el('span', { style: 'font-size:28px' }, you.emoji),
          el('div', {}, el('div', { style: 'font-family:Cinzel;font-weight:600;font-size:19px' }, you.name),
            el('div', { class: 'muted' }, `Level ${you.level} ${you.archetypeName} · ${you.hp}/${you.maxHp} HP`))),
        isHost
          ? el('button', { class: 'btn full', disabled: state.party.length < 1, onclick: () => socket.emit('start_adventure', {}, (r) => { if (r && !r.ok) toast(r.error); }) }, '🎲  Begin the adventure')
          : el('div', { class: 'muted', style: 'text-align:center' }, 'Waiting for the host to begin…'));
      actionCard = heroLine;
    }

    const node = el('div', { class: 'wrap stack' },
      el('div', { class: 'brand', style: 'margin-bottom:0' },
        el('div', { style: 'font-size:34px' }, state.adventure.emoji || '🐉'),
        el('h2', { style: 'margin:6px 0 0;color:var(--accent)' }, state.adventure.title)),
      codeBox,
      actionCard,
      rosterCard,
      el('div', { style: 'text-align:center' }, el('a', { href: '#', onclick: (e) => { e.preventDefault(); openHowto(); } }, 'How to play')),
    );
    setScreen(node);
  }

  function renderClassPicker() {
    const nameInput = el('input', { type: 'text', maxlength: '24', placeholder: 'Hero name', value: myName });
    let pick = renderClassPicker._pick || null;
    const cardsWrap = el('div', { class: 'choices' });
    function paint() {
      cardsWrap.replaceChildren(...meta.archetypes.map((a) => {
        const stats = el('div', { class: 'stats' },
          el('span', { class: 'pill' }, `${a.maxHp} HP`), el('span', { class: 'pill' }, `AC ${a.ac}`),
          ...topStats(a.stats).map((s) => el('span', { class: 'pill' }, s)));
        return el('button', { class: 'choice' + (pick === a.id ? ' selected' : ''), onclick: () => { pick = renderClassPicker._pick = a.id; paint(); } },
          el('div', { class: 'ttl' }, el('span', {}, a.emoji), a.name),
          el('div', { class: 'sub' }, a.tagline),
          el('div', { class: 'sub', style: 'font-size:14px;margin-top:6px' }, a.description),
          stats);
      }));
    }
    paint();
    const create = el('button', { class: 'btn full', onclick: () => {
      if (!pick) return toast('Pick a class.');
      const nm = nameInput.value.trim() || myName;
      socket.emit('create_character', { archetype: pick, name: nm }, (r) => { if (r && !r.ok) toast(r.error); });
    } }, 'Create your hero');
    return el('div', { class: 'card stack' },
      el('h3', { style: 'margin:0' }, '🎭 Choose your hero'),
      el('label', { class: 'field' }, 'Name'), nameInput,
      el('label', { class: 'field' }, 'Class'), cardsWrap,
      create);
  }
  function topStats(stats) {
    return Object.entries(stats).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => `${k} ${v}`);
  }

  // ===================================================================== GAME
  function mountGame() {
    lastLogId = 0;
    const node = el('div', { class: 'table' },
      // topbar
      el('div', { class: 'topbar' },
        el('div', { class: 'scene-box' },
          el('div', { class: 'scene-name', id: 'sceneName' }, ''),
          el('div', { class: 'scene-sub', id: 'sceneSub' }, '')),
        el('div', { class: 'row' },
          el('span', { class: 'hp-pill', id: 'hpPill' }, ''),
          el('button', { class: 'iconbtn', id: 'sheetBtn', title: 'Your hero', onclick: openSheet }, '🎭'),
          el('button', { class: 'iconbtn', title: 'How to play', onclick: openHowto }, '?'))),
      // party strip
      el('div', { class: 'party-strip', id: 'partyStrip' }),
      // feed
      el('div', { class: 'feed', id: 'feed' }),
      // gm thinking (toggled)
      el('div', { class: 'gm-thinking hidden', id: 'gmThinking' },
        el('span', {}, 'The Game Master weaves fate'),
        el('span', { class: 'orbs' }, el('i', {}), el('i', {}), el('i', {}))),
      // composer
      buildComposer(),
    );
    setScreen(node);
  }

  function buildComposer() {
    const ta = el('textarea', { id: 'composerInput', maxlength: '500', placeholder: 'What does your hero do?' });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); doSend(); } });
    const sendBtn = el('button', { class: 'btn', id: 'sendBtn', onclick: doSend }, 'Send');

    const doTab = el('div', { class: 'tab active', onclick: () => switchTab('do') }, '⚔️ Do');
    const sayTab = el('div', { class: 'tab', onclick: () => switchTab('say') }, '💬 Say');

    // Full-width, its own row (host only) — clear tap target on mobile.
    const resolveBtn = el('button', { class: 'btn full', id: 'resolveBtn', style: 'display:none', onclick: () => socket.emit('resolve_round', {}, (r) => { if (r && !r.ok) toast(r.error); }) }, 'Resolve round ▶');

    const reacts = el('div', { class: 'reacts' }, ...['👍', '😂', '😱', '🔥', '❤️', '🎲'].map((e) =>
      el('button', { onclick: () => socket.emit('react', { emoji: e }) }, e)));

    return el('div', { class: 'composer' },
      el('div', { class: 'tabs', id: 'tabs' }, doTab, sayTab),
      el('div', { class: 'send-row' }, ta, sendBtn),
      el('div', { class: 'status-line' },
        el('span', { id: 'statusText' }, ''),
        reacts),
      resolveBtn);
  }

  function switchTab(t) {
    composerTab = t;
    const tabs = $('#tabs').children;
    tabs[0].classList.toggle('active', t === 'do');
    tabs[1].classList.toggle('active', t === 'say');
    const ta = $('#composerInput');
    ta.placeholder = t === 'do' ? 'What does your hero do?' : 'Say something to the table…';
    $('#sendBtn').textContent = t === 'do' ? 'Send' : 'Say';
  }

  function doSend() {
    const ta = $('#composerInput');
    const text = ta.value.trim();
    if (!text) return;
    if (composerTab === 'do') {
      socket.emit('submit_action', { text }, (r) => { if (r && r.ok) { ta.value = ''; toast('Action submitted ⚔️'); } else if (r) toast(r.error); });
    } else {
      socket.emit('chat', { text }, (r) => { if (r && r.ok) ta.value = ''; else if (r) toast(r.error); });
    }
  }

  function updateGame() {
    // scene + hp
    $('#sceneName').textContent = state.scene.location || state.adventure.title;
    $('#sceneSub').textContent = `Round ${state.round.number} · ${questTag(state.quest)}`;
    const you = state.you;
    const pill = $('#hpPill');
    if (you) {
      pill.style.display = '';
      pill.textContent = `${you.emoji} ${you.hp}/${you.maxHp} HP`;
      pill.style.borderColor = you.hp / you.maxHp < 0.34 ? 'var(--bad)' : 'var(--border)';
      pill.style.color = you.downed ? 'var(--bad)' : 'var(--fg)';
    } else { pill.style.display = 'none'; }

    // party strip
    const strip = $('#partyStrip');
    strip.replaceChildren(...state.party.map((p) => {
      const frac = p.maxHp ? p.hp / p.maxHp : 0;
      const isYou = you && p.id === youId();
      return el('div', { class: 'mini' + (isYou ? ' you' : '') + (p.downed ? ' downed' : '') },
        el('div', { class: 'nm' }, p.emoji, p.name.split(' ')[0],
          p.submitted ? el('span', { title: 'action ready', style: 'color:var(--good)' }, '✓') : null,
          !p.connected ? el('span', { class: 'off' }, '·away') : null),
        el('div', { class: 'hpbar' + (frac < 0.34 ? ' low' : '') }, el('span', { style: `width:${Math.round(frac * 100)}%` })),
        el('div', { class: 'hptext' }, `${p.hp}/${p.maxHp}${p.downed ? ' · downed' : ''}`));
    }));

    // feed (incremental)
    appendNewBeats();

    // gm thinking
    $('#gmThinking').classList.toggle('hidden', !state.gmBusy);

    // composer status + resolve button
    const r = state.round;
    const statusText = $('#statusText');
    if (state.gmBusy) statusText.textContent = 'The Game Master is resolving…';
    else statusText.textContent = `${r.submittedCount}/${r.liveCount} hero${r.liveCount === 1 ? '' : 'es'} ready` + (r.youSubmitted ? ' · you’re in ✓' : '');

    const resolveBtn = $('#resolveBtn');
    if (state.isHost) {
      resolveBtn.style.display = '';
      resolveBtn.disabled = state.gmBusy || r.submittedCount === 0;
    } else { resolveBtn.style.display = 'none'; }

    // disable sending while GM busy in 'do' mode? allow queueing — keep enabled.
    $('#sendBtn').disabled = false;
  }

  function youId() {
    const mine = state.party.find((p) => p.name === (state.you && state.you.name));
    return mine ? mine.id : null;
  }
  function questTag(q) {
    if (!q) return '';
    if (q.status === 'complete') return '✅ ' + q.title;
    if (q.status === 'failed') return '❌ ' + q.title;
    return '📜 ' + (q.objective || q.title);
  }

  function appendNewBeats() {
    const feed = $('#feed');
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
    const fresh = state.log.filter((e) => e.id > lastLogId);
    for (const e of fresh) { const node = renderBeat(e); if (node) feed.append(node); lastLogId = Math.max(lastLogId, e.id); }
    if (fresh.length && atBottom) feed.scrollTop = feed.scrollHeight;
  }

  function renderBeat(e) {
    switch (e.type) {
      case 'narration': {
        const demo = /^\[DEMO GM\]/.test(e.text || '');
        return el('div', { class: 'beat' },
          el('div', { class: 'narration' + (demo ? ' demo' : '') },
            el('span', { class: 'gm-tag' }, 'Game Master'),
            el('span', { text: e.text })));
      }
      case 'action':
        return el('div', { class: 'beat action-beat' }, (e.emoji || '') + ' ', el('b', { text: e.character }), ' — ', e.text);
      case 'chat':
        return el('div', { class: 'beat chat-beat' }, el('span', { class: 'nm' }, `${e.emoji || '💬'} ${e.character}: `), el('span', { text: e.text }));
      case 'scene':
        return el('div', { class: 'beat scene-beat' }, el('div', { class: 'ln', text: e.location }), el('div', { class: 'desc', text: e.text }));
      case 'levelup':
        return el('div', { class: 'beat levelup-beat', text: e.text });
      case 'system':
        return el('div', { class: 'beat sys-beat', text: e.text });
      case 'roll':
        return renderRoll(e);
      default: return null;
    }
  }

  function renderRoll(e) {
    const critClass = e.crit === 'hit' ? ' crit-hit' : e.crit === 'miss' ? ' crit-miss' : '';
    const parts = [el('span', { class: 'die' }, '🎲')];
    if (e.character || e.reason) parts.push(el('span', { class: 'who' }, [e.character, e.reason].filter(Boolean).join(' · ')));
    const rollsTxt = (e.rolls && e.rolls.length) ? e.rolls.join('+') + (e.mod ? (e.mod > 0 ? `+${e.mod}` : `${e.mod}`) : '') : '';
    parts.push(el('span', { class: 'val' }, `${rollsTxt ? rollsTxt + ' = ' : ''}${e.total}`));
    if (e.dc != null) parts.push(el('span', { class: 'who' }, `vs DC ${e.dc}`));
    if (e.outcome) parts.push(el('span', { class: 'res ' + e.outcome }, e.outcome === 'success' ? 'Success' : 'Fail'));
    if (e.crit === 'hit') parts.push(el('span', { class: 'res success' }, 'CRIT!'));
    if (e.crit === 'miss') parts.push(el('span', { class: 'res failure' }, 'fumble'));
    return el('div', { class: 'beat roll-beat' }, el('div', { class: 'roll' + critClass }, ...parts));
  }

  // ================================================================== DRAWERS
  function openDrawer(contentNode) {
    closeDrawer();
    const backdrop = el('div', { class: 'drawer-backdrop', id: 'drawerBackdrop', onclick: closeDrawer });
    const drawer = el('div', { class: 'drawer', id: 'drawer', onclick: (e) => e.stopPropagation() }, contentNode);
    backdrop.append(drawer);
    document.body.append(backdrop);
  }
  function closeDrawer() { const b = $('#drawerBackdrop'); if (b) b.remove(); }

  function openSheet() {
    const you = state && state.you;
    if (!you) return toast('You have no hero yet.');
    const stats = el('div', { class: 'sheet-stats' }, ...Object.entries(you.stats).map(([k, v]) =>
      el('div', { class: 'sheet-stat' }, el('div', { class: 'k' }, k), el('div', { class: 'v' }, v),
        el('div', { class: 'm' }, fmtMod(you.mods[k])))));
    const abilities = el('div', {}, ...you.abilities.map((a) =>
      el('div', { class: 'ability' }, el('div', { class: 'an' }, a.name), el('div', { class: 'ad' }, a.desc))));
    const inv = el('div', { class: 'inv-list' }, ...you.inventory.map((i) => el('span', { class: 'pill', style: 'font-size:13px' }, i)));
    const content = el('div', {},
      el('div', { class: 'spread' }, el('h2', {}, `${you.emoji} ${you.name}`), el('button', { class: 'iconbtn', onclick: closeDrawer }, '✕')),
      el('div', { class: 'muted', style: 'font-family:Cinzel' }, `Level ${you.level} ${you.archetypeName}`),
      el('div', { class: 'row', style: 'gap:14px;margin-top:8px;font-family:Cinzel' },
        el('span', {}, `❤️ ${you.hp}/${you.maxHp}`), el('span', {}, `🛡️ AC ${you.ac}`),
        el('span', {}, `✨ ${you.xp} XP`), el('span', {}, `🪙 ${you.gold}`)),
      you.conditions && you.conditions.length ? el('div', { class: 'cond', style: 'margin-top:6px' }, 'Conditions: ' + you.conditions.join(', ')) : null,
      el('h3', { style: 'color:var(--accent)' }, 'Abilities'), abilities,
      el('h3', { style: 'color:var(--accent)' }, 'Inventory'), inv,
      el('div', { style: 'height:14px' }),
      el('button', { class: 'btn ghost full', onclick: () => { closeDrawer(); leave(); } }, 'Leave campaign'));
    openDrawer(content);
  }
  function fmtMod(n) { return n >= 0 ? `+${n}` : `${n}`; }

  // ================================================================ utilities
  function copyInvite() {
    const url = `${location.origin}/?join=${state.code}`;
    navigator.clipboard?.writeText(url).then(() => toast('Invite link copied!')).catch(() => toast(`Code: ${state.code}`));
  }
  function leave() {
    socket.emit('leave', {}, () => {});
    joinedCode = null; state = null; preScreen = 'home'; mountedScreen = null;
    render();
  }
  function floatReaction(emoji) {
    const layer = $('#reactions');
    const n = el('div', { class: 'react-float' }, emoji);
    n.style.left = (10 + Math.random() * 80) + 'vw';
    n.style.bottom = '120px';
    layer.append(n);
    setTimeout(() => n.remove(), 2300);
  }

  // how-to modal
  function openHowto() { $('#howto').hidden = false; }
  document.addEventListener('click', (e) => { if (e.target.matches('[data-close-howto]') || e.target.id === 'howto') $('#howto').hidden = true; });

  // deep-link join (?join=CODE)
  const joinParam = new URLSearchParams(location.search).get('join');
  if (joinParam) { $('#screen'); /* fill code once name set */ setTimeout(() => { const ci = document.querySelector('input[placeholder="CODE"]'); if (ci) ci.value = joinParam.toUpperCase(); }, 50); }

  render();
})();
