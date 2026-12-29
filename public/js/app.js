// The page controller. One board is on screen at a time:
//   private  lives only in this browser (the default people-watching card, or "Copy this board")
//   shared   lives on the server at /b/:id; this browser holds a player token and maybe the creator key
//   gone     a shared link that no longer works

import { DEFAULT_FREE_TEXT, cleanItems, deal, isMarked, needed, score, setMark } from './card.js';
import { DEFAULT_TITLE, PEOPLE_WATCHING } from './phrases.js';
import { store } from './store.js';
import { api, connect, createMarkQueue } from './sync.js';
import { createMenu } from './ui/menu.js';
import { createForm } from './ui/create.js';
import { createShare } from './ui/share.js';
import { renderPlayers } from './ui/players.js';
import { createConfetti } from './ui/confetti.js';
import { toast } from './ui/toast.js';
import { wireClose } from './ui/dialog.js';

const $ = (s) => document.querySelector(s);
const FONT_SCALE = { 3: 5.4, 4: 4.6, 5: 3.9 }; // % of the card's width; fitText() shrinks what doesn't fit
const ID_RE = /^\/b\/([A-Za-z0-9]{4,24})\/?$/;

const els = {
  app: $('#app'), title: $('#title'), sub: $('#sub'), meta: $('#meta'), board: $('#board'), grid: $('#grid'), letters: $('#letters'),
  count: $('#count'), menuBtn: $('#menuBtn'), home: $('#home'), doneEditing: $('#doneEditing'), gone: $('#gone'),
  cta: $('#cta'), ctaHead: $('#ctaHead'), ctaActions: $('#ctaActions'),
  stopConfetti: $('#stopConfetti'), players: $('#players'), playerList: $('#playerList'),
};

const menu = createMenu({ button: $('#menuBtn'), word: $('#menuWord'), panel: $('#menu'), card: $('#card') });
const form = createForm({ onSubmit: submitBoardForm });
const share = createShare();
const confetti = createConfetti($('#confetti'));

let S = { kind: 'loading' };
let editing = false;
let popIdx = -1;
let seen = { key: '', lines: 0, blackout: false }; // last result rendered, to spot a new bingo or blackout
let dismissed = ''; // confetti stopped for this board + bingo count

// --- Private boards ------------------------------------------------------------------------------

function freshPrivate(src = {}) {
  const b = {
    title: src.title || DEFAULT_TITLE,
    items: src.items ?? PEOPLE_WATCHING.slice(),
    size: src.size ?? 5,
    free: src.free ?? true,
    freeText: src.freeText || DEFAULT_FREE_TEXT,
    mode: src.mode ?? 'cards',
    marks: 0,
  };
  b.cells = deal(b.items, b.size, b.free) ?? deal(PEOPLE_WATCHING, 5, true);
  if (b.cells.length !== b.size * b.size) Object.assign(b, { items: PEOPLE_WATCHING.slice(), size: 5, free: true });
  return b;
}

function loadPrivate() {
  const b = store.priv;
  const ok = b && Array.isArray(b.items) && Array.isArray(b.cells) && b.cells.length === b.size * b.size;
  if (ok) return b;
  const fresh = freshPrivate();
  store.priv = fresh;
  return fresh;
}

const savePrivate = () => {
  if (S.kind === 'private') store.priv = S.board;
};

// --- What's on screen ----------------------------------------------------------------------------

const isOwner = () => S.kind === 'private' || (S.kind === 'shared' && S.isCreator);
const settingsOf = (b) => ({ title: b.title, items: b.items, size: b.size, free: b.free, freeText: b.freeText, mode: b.mode });

/** The card on screen: cells, marks (with unsent marks applied), and who marked what. */
function view() {
  if (S.kind === 'private') {
    const b = S.board;
    return { ...settingsOf(b), cells: b.cells, marks: b.marks, by: null, key: 'private' };
  }
  if (S.kind !== 'shared' || !S.board) return null;
  const b = S.board;
  const key = `${b.id}:${b.rev}`;
  let cells, marks, by = null;
  if (b.mode === 'shared') {
    cells = b.shared.cells;
    marks = b.shared.marks;
    by = b.shared.by.slice();
  } else {
    if (!S.me?.card) return null;
    cells = S.me.card;
    marks = S.me.marks;
  }
  for (const [cell, on] of S.queue.pending) {
    marks = setMark(marks, cell, on);
    if (by) by[cell] = on ? by[cell] ?? S.me?.id : null;
  }
  return { ...settingsOf(b), cells, marks, by, key };
}

/** Whether the private board has marks or was customized. The browser holds one, so a new one replaces it. */
function privateInUse() {
  const b = store.priv;
  return Boolean(b && (b.marks || b.title !== DEFAULT_TITLE || JSON.stringify(b.items) !== JSON.stringify(PEOPLE_WATCHING)));
}

function anyMarked() {
  if (S.kind === 'shared') return true; // someone else may have marks we can't see
  const v = view();
  return Boolean(v && v.marks);
}

// --- Rendering -----------------------------------------------------------------------------------

function render(focusIdx) {
  const v = view();
  els.app.setAttribute('aria-busy', String(S.kind === 'loading' || (S.kind === 'shared' && !v)));
  const sc = v ? score(v.cells, v.marks) : null;
  renderHeader(v, sc);
  els.gone.hidden = S.kind !== 'gone';
  els.board.hidden = S.kind === 'gone';
  els.menuBtn.hidden = S.kind === 'gone';
  els.home.hidden = S.kind === 'gone'; // the title already says Bingo there
  if (S.kind !== 'gone') renderGrid(v, focusIdx);
  renderStatus(v, sc);
  renderCelebration(v, sc);
  renderPlayers(els.players, els.playerList, {
    board: S.kind === 'shared' ? S.board : null,
    meId: S.me?.id,
    online: new Set(S.online ?? []),
  });
  menu.set(menuEntries());
}

const RULES_UNTIL = 3; // marks: by then you know how to play

function renderHeader(v, sc) {
  const title = v?.title ?? S.board?.title ?? (S.kind === 'gone' ? 'Bingo' : S.kind === 'shared' ? 'Loading…' : DEFAULT_TITLE);
  els.title.textContent = title;
  document.title = /bingo/i.test(title) ? title : `${title} · Bingo`;
  if (S.kind === 'gone') els.sub.textContent = '';
  else if (editing) els.sub.textContent = 'Tap a square to rewrite it.';
  else if (v) els.sub.textContent = `Tap a square when you spot it. ${v.size} in a row, column or diagonal wins.`;
  else els.sub.textContent = 'Getting your card…';
  els.sub.hidden = S.kind === 'gone';
  els.sub.classList.toggle('spent', Boolean(sc) && !editing && sc.found >= RULES_UNTIL);

  els.meta.textContent = '';
  els.meta.hidden = !(S.kind === 'shared' && S.board);
  if (els.meta.hidden) return;
  const b = S.board;
  const online = new Set(S.online ?? []);
  const here = b.players.filter((p) => online.has(p.id)).length;
  if (S.me) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'me-chip';
    chip.title = 'Change your name';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.setProperty('--c', S.me.color);
    const name = document.createElement('span');
    name.className = 'me-name';
    name.textContent = S.me.name;
    chip.append(dot, name, '✎');
    chip.addEventListener('click', openRename);
    els.meta.append(chip);
  }
  const who = document.createElement('span');
  who.className = 'who';
  who.textContent = `${b.players.length} playing${here > 1 ? ` · ${here} here` : ''}`;
  els.meta.append(who);
}

function renderGrid(v, focusIdx) {
  const grid = els.grid;
  // Don't rebuild under someone who is typing in a square.
  if (editing && grid.contains(document.activeElement)) return;
  grid.classList.toggle('editing', editing);
  grid.classList.toggle('loading', !v);
  const size = v?.size ?? 5;
  grid.style.setProperty('--n', size);
  grid.style.setProperty('--fs', FONT_SCALE[size] ?? 3.9);
  els.letters.hidden = size !== 5; // B-I-N-G-O has five letters
  grid.textContent = '';
  if (!v) {
    for (let i = 0; i < 25; i++) grid.append(Object.assign(document.createElement('div'), { className: 'cell' }));
    return;
  }
  const sc = score(v.cells, v.marks);
  grid.classList.toggle('all-marked', sc.blackout && !editing);
  const colors = new Map((S.board?.players ?? []).map((p) => [p.id, p.color]));
  v.cells.forEach((text, i) => {
    const free = text === null;
    const on = free || isMarked(v.marks, i);
    const d = document.createElement('div');
    d.className = ['cell', on ? 'on' : '', sc.win.has(i) ? 'win' : '', free ? 'free' : '', i === popIdx ? 'pop' : '',
      S.kind === 'shared' && S.queue.pending.has(i) ? 'pending' : ''].filter(Boolean).join(' ');
    d.textContent = free ? v.freeText : text;
    d.dataset.i = i;
    d.style.setProperty('--i', i);
    if (editing) {
      d.contentEditable = 'plaintext-only';
      if (d.contentEditable !== 'plaintext-only') d.contentEditable = 'true';
      d.spellcheck = true;
      d.setAttribute('aria-label', 'Edit square');
    } else {
      d.tabIndex = 0;
      d.setAttribute('role', 'gridcell');
      if (!free) d.setAttribute('aria-pressed', String(on));
      else d.setAttribute('aria-label', `${v.freeText} (free square, always marked)`);
    }
    if (v.by && v.by[i] && !free) {
      const dot = document.createElement('span');
      dot.className = 'by';
      dot.style.setProperty('--c', colors.get(v.by[i]) ?? 'var(--muted)');
      const who = S.board.players.find((p) => p.id === v.by[i]);
      if (who) d.title = `Marked by ${who.name}`;
      d.append(dot);
    }
    grid.append(d);
  });
  popIdx = -1;
  fitText();
  if (focusIdx != null) grid.children[focusIdx]?.focus();
}

/** Shrink the text of any square it doesn't fit in, so long words never touch the edge. */
function fitText() {
  const cells = [...els.grid.querySelectorAll('.cell')].filter((c) => c.firstChild);
  if (editing || !els.grid.offsetWidth) return; // hidden behind the menu: the observer below runs this later
  for (const c of cells) c.style.fontSize = c.style.overflowWrap = '';
  $('#card').classList.add('measuring'); // a turning card or popping square measures wrong
  const range = document.createRange();
  const spills = (c) => {
    range.selectNodeContents(c.firstChild); // the text, not the player's dot
    const t = range.getBoundingClientRect();
    return t.width > c.clientWidth - 4 || t.height > c.clientHeight - 4;
  };
  for (const c of cells.filter(spills)) {
    let px = parseFloat(getComputedStyle(c).fontSize);
    while (px > 9 && spills(c)) c.style.fontSize = `${(px -= 0.5)}px`;
    if (spills(c)) c.style.overflowWrap = 'anywhere';
  }
  $('#card').classList.remove('measuring');
}
new ResizeObserver(fitText).observe(els.grid);
document.fonts?.ready.then(fitText);
document.fonts?.addEventListener?.('loadingdone', fitText);

function renderStatus(v, sc) {
  els.doneEditing.hidden = !editing;
  if (!v || !sc) {
    els.count.textContent = '';
    return;
  }
  els.count.textContent = `${sc.found} of ${sc.total} spotted`;
}

function renderCelebration(v, sc) {
  const lines = sc?.lines ?? 0;
  const key = v?.key ?? '';
  const sig = `${key}:${lines}`;
  const isNew = key === seen.key && lines > seen.lines;
  const newBlackout = key === seen.key && Boolean(sc?.blackout) && !seen.blackout;
  seen = { key, lines, blackout: Boolean(sc?.blackout) };
  if (!sc?.blackout) endBlackout();

  if (isNew) {
    els.ctaHead.classList.remove('pop');
    void els.ctaHead.offsetWidth;
    els.ctaHead.classList.add('pop');
  }
  const winning = lines > 0 && S.kind !== 'gone';
  els.cta.hidden = !winning;
  if (!winning) {
    confetti.stop();
    disarm();
    dismissed = ''; // the next bingo gets its confetti, even with the same line count
    return;
  }
  els.ctaHead.textContent = sc.blackout ? 'BLACKOUT!' : lines > 1 ? `BINGO ×${lines}!` : 'BINGO!';
  renderCtaActions();
  if (newBlackout) celebrateBlackout();
  else if (dismissed !== sig && !editing) confetti.rain();
  els.stopConfetti.hidden = !confetti.raining;
}

// --- Blackout: a full-screen takeover, fireworks out front, then back to the confetti rain ----------

const bo = { el: $('#blackout'), timer: 0 };
// Each letter of BLACK / OUT! bounces on its own beat; the words stack on narrow screens.
let letter = 0;
$('#boTitle').replaceChildren(
  ...['BLACK', 'OUT!'].map((word) => {
    const w = document.createElement('span');
    w.className = 'bo-word';
    w.setAttribute('aria-hidden', 'true');
    for (const ch of word) {
      const span = document.createElement('span');
      span.textContent = ch;
      span.style.animationDelay = `${letter * 0.06}s, ${0.6 + letter * 0.08}s`;
      letter++;
      w.append(span);
    }
    return w;
  }),
);

function celebrateBlackout() {
  clearTimeout(bo.timer);
  bo.el.classList.remove('bye');
  bo.el.hidden = false;
  $('#confetti').classList.add('front');
  confetti.party();
  els.app.classList.remove('shake');
  void els.app.offsetWidth;
  els.app.classList.add('shake');
  bo.timer = setTimeout(endBlackout, 6500);
}

function endBlackout() {
  clearTimeout(bo.timer);
  if (bo.el.hidden) return;
  bo.el.classList.add('bye');
  bo.timer = setTimeout(() => {
    bo.el.hidden = true;
    bo.el.classList.remove('bye');
    $('#confetti').classList.remove('front');
  }, 500);
}
bo.el.addEventListener('click', endBlackout);
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') endBlackout();
});

// The win panel's first button asks for a second tap when it resets everyone or replaces your
// private board, like the menu does. Live updates redraw the buttons, so the armed state lives out here.
let armed = 0;
function disarm() {
  clearTimeout(armed);
  armed = 0;
}
function onSecondTap(action) {
  if (armed) {
    disarm();
    action();
    return;
  }
  armed = setTimeout(() => {
    disarm();
    renderCtaActions();
  }, 3000);
  renderCtaActions();
  els.ctaActions.firstElementChild.focus();
}

function renderCtaActions() {
  const btn = (label, onClick, primary) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = primary ? 'btn primary glow' : 'btn glow';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };
  els.ctaActions.textContent = '';
  const first = (label, action, consequence) => {
    if (!consequence) return btn(label, action, true);
    const b = btn(armed ? `Tap again: ${consequence}` : label, () => onSecondTap(action), true);
    if (armed) b.dataset.armed = '1';
    return b;
  };
  if (!isOwner()) els.ctaActions.append(first('Copy this board', copyBoard, privateInUse() && 'replaces yours'));
  else if (S.kind === 'private') els.ctaActions.append(first('New card', newRound));
  else els.ctaActions.append(first('New round for everyone', newRound, 'resets everyone'));
  els.ctaActions.append(btn('New board', openCreate));
}

$('#goneCreate').addEventListener('click', openCreate);

els.stopConfetti.addEventListener('click', () => {
  const v = view();
  if (v) dismissed = `${v.key}:${score(v.cells, v.marks).lines}`;
  confetti.stop();
  els.stopConfetti.hidden = true;
});

// Hints are only for a consequence, or to tell two entries apart.
function menuEntries() {
  const create = { label: 'New board', onSelect: openCreate };
  if (S.kind === 'gone' || S.kind === 'loading') return [create];
  const shared = S.kind === 'shared';
  const sharedCard = shared && S.board?.mode === 'shared';
  const entries = [
    { label: 'Share & QR', onSelect: openShare, free: true },
  ];
  if (isOwner()) {
    entries.push(
      {
        label: shared ? 'New round' : 'New card',
        hint: sharedCard ? 'A new card for everyone' : shared ? 'New cards for everyone' : '',
        onSelect: newRound,
        confirm: anyMarked,
      },
      {
        label: 'Clear marks',
        hint: shared ? 'Clears everyone’s marks' : '',
        onSelect: clearMarks,
        confirm: anyMarked,
      },
      { label: editing ? 'Done' : 'Edit squares', hint: editing ? '' : 'Fix the text on a square', onSelect: toggleEditing },
      { label: 'Edit board', onSelect: openEditBoard },
    );
  } else {
    entries.push({
      label: 'Copy this board',
      hint: privateInUse() ? 'Replaces your board' : '',
      onSelect: copyBoard,
      confirm: privateInUse,
    });
  }
  entries.push(create);
  if (shared) entries.push({ href: '/mine', label: 'My board' });
  return entries;
}

// --- Playing -------------------------------------------------------------------------------------

function tap(i) {
  if (editing) return;
  const v = view();
  if (!v || v.cells[i] === null) return;
  const on = !isMarked(v.marks, i);
  if (on) popIdx = i;
  if (S.kind === 'private') {
    S.board.marks = setMark(S.board.marks, i, on);
    savePrivate();
  } else if (S.kind === 'shared' && S.me) {
    S.queue.push(i, on);
  } else return;
  render(i);
}

els.grid.addEventListener('click', (e) => {
  const cell = e.target.closest('.cell');
  if (cell && cell.dataset.i != null) tap(Number(cell.dataset.i));
});
els.grid.addEventListener('keydown', (e) => {
  const cell = e.target.closest('.cell');
  if (!cell) return;
  if (editing) {
    if (e.key === 'Enter') {
      e.preventDefault();
      cell.blur();
    }
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    tap(Number(cell.dataset.i));
  }
});

// Edit squares: save a square's new text when it loses focus.
els.grid.addEventListener('focusout', (e) => {
  const cell = e.target.closest('.cell');
  if (!editing || !cell) return;
  const i = Number(cell.dataset.i);
  const v = view();
  if (!v) return;
  const isFree = v.cells[i] === null;
  const old = isFree ? v.freeText : v.cells[i];
  const text = cell.textContent.replace(/\s+/g, ' ').trim();
  if (!text || text === old) {
    cell.textContent = old;
    return;
  }
  const limit = isFree ? 40 : 80;
  if (text.length > limit) {
    toast(`Squares can be at most ${limit} characters.`);
    cell.textContent = old;
    return;
  }
  if (!isFree && v.items.some((x) => x !== old && x.toLowerCase() === text.toLowerCase())) {
    toast(`“${text}” is already on the list.`);
    cell.textContent = old;
    return;
  }
  if (S.kind === 'private') {
    const b = S.board;
    if (isFree) b.freeText = text;
    else {
      b.cells[i] = text;
      b.items = b.items.includes(old) ? b.items.map((x) => (x === old ? text : x)) : [...b.items, text];
    }
    savePrivate();
    return;
  }
  const req = isFree
    ? api.edit(S.id, S.key, { ...settingsOf(S.board), freeText: text })
    : api.renameItem(S.id, S.key, old, text);
  req.catch((err) => {
    toast(err.message);
    cell.textContent = old;
  });
});

function toggleEditing() {
  editing = !editing;
  if (editing) confetti.stop();
  render();
}
els.doneEditing.addEventListener('click', () => {
  document.activeElement?.blur();
  editing = false;
  render();
});

async function newRound() {
  if (editing) toggleEditing();
  if (S.kind === 'private') {
    const b = S.board;
    b.cells = deal(b.items, b.size, b.free) ?? b.cells;
    b.marks = 0;
    savePrivate();
    render();
    return;
  }
  try {
    S.queue.clear();
    await api.round(S.id, S.key);
    toast('New round! Everyone has a fresh card.');
  } catch (err) {
    toast(err.message);
  }
}

async function clearMarks() {
  if (S.kind === 'private') {
    S.board.marks = 0;
    savePrivate();
    render();
    return;
  }
  try {
    S.queue.clear();
    await api.clear(S.id, S.key);
  } catch (err) {
    toast(err.message);
  }
}

// --- Boards: create, edit, copy, share -------------------------------------------------------------

function openCreate() {
  form.open({
    kind: 'create',
    ask: (v, kind) => (kind === 'private' && privateInUse() ? 'This replaces the board you have now.' : ''),
    values: { title: '', items: [], size: 5, free: true, freeText: DEFAULT_FREE_TEXT, mode: 'cards' },
  });
}

function openEditBoard() {
  if (!S.board) return;
  const shared = S.kind === 'shared';
  form.open({
    kind: 'edit',
    values: settingsOf(S.board),
    lockMode: shared,
    ask: (v) => (shared && S.board && redeals(S.board, v) ? 'This deals everyone a new card and clears their marks.' : ''),
  });
}

/** Whether saving these settings deals new cards. The server decides the same way. */
const redeals = (b, v) => v.size !== b.size || v.free !== b.free || JSON.stringify(v.items) !== JSON.stringify(b.items);

const unreachable = (err) => err.status === 0 || err.status >= 500 || err.status === 429;

async function submitBoardForm(values, kind) {
  if (kind === 'private') {
    store.priv = freshPrivate(values);
    go('/mine');
    return;
  }
  if (kind === 'create') {
    let created;
    try {
      created = await api.create({ ...values, name: store.name || undefined });
    } catch (err) {
      if (!unreachable(err)) throw err;
      // Keep their work as a private board and offer the link again from there.
      store.priv = freshPrivate(values);
      go('/mine');
      share.error({ message: err.message, retry: () => shareSelected(values.mode) });
      return;
    }
    adopt(created);
    go(`/b/${created.id}`, { thenShare: true });
    return;
  }

  // Edit board
  if (S.kind === 'private') {
    const b = S.board;
    const redeal = redeals(b, values);
    Object.assign(b, values);
    if (redeal) {
      b.cells = deal(b.items, b.size, b.free);
      b.marks = 0;
    }
    savePrivate();
    render();
    return;
  }
  const { mode, ...settings } = values;
  const r = await api.edit(S.id, S.key, settings);
  toast(r.redeal ? 'Saved. Everyone has a fresh card.' : 'Saved.');
}

function copyBoard() {
  const b = S.board;
  if (!b) return;
  store.priv = freshPrivate(settingsOf(b));
  go('/mine');
  toast('Your own copy. Share it whenever you like.');
}

function openShare() {
  if (S.kind === 'private') {
    share.offer({ mode: S.board.mode, onGetLink: shareSelected });
    return;
  }
  if (S.kind !== 'shared' || !S.board) return;
  share.ready({ url: `${location.origin}/b/${S.id}`, qr: api.qrUrl(S.id), mode: S.board.mode, title: S.board.title });
}

/** Turn the private board into a shared one, keeping its card and marks. */
async function shareSelected(mode) {
  if (S.kind !== 'private') return;
  const b = S.board;
  b.mode = mode;
  savePrivate();
  share.loading();
  try {
    const created = await api.create({ ...settingsOf(b), mode, card: b.cells, marks: b.marks, name: store.name || undefined });
    adopt(created);
    store.priv = null; // the board moved to the server; /mine deals a fresh one next time
    go(`/b/${created.id}`, { thenShare: true });
  } catch (err) {
    share.error({ message: err.message, retry: () => shareSelected(mode) });
  }
}

/** Remember the keys for a board this browser just created. */
function adopt(created) {
  store.saveBoard(created.id, { creatorKey: created.creatorKey, token: created.player.token, playerId: created.player.id });
  if (!store.name) store.name = created.player.name;
}

// --- Names ---------------------------------------------------------------------------------------

const nameDlg = $('#nameDlg');
wireClose(nameDlg);

function openRename() {
  $('#nInput').value = S.me?.name ?? '';
  $('#nError').textContent = '';
  nameDlg.showModal();
  $('#nInput').select();
}

$('#nameForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#nInput').value.replace(/\s+/g, ' ').trim();
  if (!name) {
    $('#nError').textContent = 'Pick something, anything.';
    return;
  }
  try {
    const r = await api.rename(S.id, S.token, name);
    store.name = r.name;
    if (S.me) S.me.name = r.name;
    nameDlg.close();
    render();
  } catch (err) {
    $('#nError').textContent = err.message;
  }
});

// --- Shared boards: loading, joining, live updates --------------------------------------------------

async function join(st) {
  const r = await api.join(st.id, store.name || undefined);
  st.token = r.player.token;
  st.me = r.me;
  store.saveBoard(st.id, { token: r.player.token, playerId: r.player.id });
  if (!store.name) store.name = r.player.name;
}

async function sendMark(st, cell, on) {
  try {
    const r = await api.mark(st.id, st.token, cell, on);
    if (st.board?.mode === 'cards' && st.me) st.me.marks = r.marks;
  } catch (err) {
    if (err.status !== 401) throw err;
    // Our player was dropped (idle on a full board, or storage was cleared): join again.
    await join(st);
    if (st.board?.mode === 'shared') await api.mark(st.id, st.token, cell, on);
  }
}

let refreshing = false;
async function refreshMe(st) {
  if (refreshing) return;
  refreshing = true;
  try {
    const r = await api.get(st.id, { token: st.token, key: st.key });
    st.board = r.board;
    st.isCreator = r.isCreator;
    st.me = r.me ?? st.me;
    if (S === st) render();
  } catch {}
  refreshing = false;
}

function liveHandlers(st) {
  const mine = (fn) => (data) => {
    if (S === st) fn(data);
  };
  return {
    state: mine((snap) => {
      const { online, ...board } = snap;
      st.board = board;
      st.online = online;
      if (st.me) {
        const me = board.players.find((p) => p.id === st.me.id);
        if (me) {
          st.me.name = me.name;
          st.me.color = me.color;
          if (board.mode === 'cards') {
            if (board.rev !== st.me.rev) refreshMe(st);
            else st.me.marks = me.marks;
          }
        }
      }
      render();
    }),
    join: mine((d) => {
      if (d.playerId !== st.me?.id) toast(`${d.name} joined`);
    }),
    bingo: mine((d) => {
      if (d.playerId === st.me?.id) return; // your own confetti says it
      toast(d.blackout ? `${d.name} got a BLACKOUT!` : `${d.name} got BINGO!`, { big: true });
    }),
    round: mine(() => {
      st.queue.clear();
      dismissed = '';
      if (!st.isCreator) toast('New round! Fresh cards dealt.');
    }),
    clear: mine(() => {
      st.queue.clear();
      if (!st.isCreator) toast('Marks cleared for a fresh start.');
    }),
    board: mine((d) => {
      if (!st.isCreator) toast(d.redeal ? 'The board changed. New cards dealt.' : 'The board was updated.');
    }),
    open: mine(() => st.queue.flush()),
    gone: mine(() => showGone(st.id)),
  };
}

async function openShared(id, { thenShare = false } = {}) {
  const saved = store.board(id);
  const st = {
    kind: 'shared', id, board: null, me: null, online: [], isCreator: false,
    key: saved.creatorKey, token: saved.token, live: null, queue: null,
  };
  st.queue = createMarkQueue(
    (cell, on) => sendMark(st, cell, on),
    (err) => {
      if (err) toast(err.message);
      if (S === st) render();
    },
  );
  S = st;
  render();
  try {
    const r = await api.get(id, { token: st.token, key: st.key });
    if (S !== st) return;
    st.board = r.board;
    st.isCreator = r.isCreator;
    st.me = r.me;
    if (!st.me) {
      try {
        await join(st);
      } catch (err) {
        if (S !== st) return;
        if (err.status === 409) return showGone(id, { title: 'This board is full.', text: err.message });
        throw err;
      }
    }
    if (S !== st) return;
    store.last = id;
    st.live = connect(id, st.me?.id, liveHandlers(st));
    render();
    if (thenShare) openShare();
  } catch (err) {
    if (S !== st) return;
    if (err.status === 404) return showGone(id);
    showGone(id, { title: 'Couldn’t load this board.', text: `${err.message} Reload the page to try again.`, keep: true });
  }
}

function showGone(id, {
  title = 'This board’s gone.',
  text = 'Unused for 90 days, or the link is mistyped.',
  keep = false,
} = {}) {
  S.live?.close?.();
  if (!keep && store.last === id) store.last = 'private';
  S = { kind: 'gone', id };
  editing = false;
  menu.close(false);
  confetti.stop();
  els.gone.querySelector('h2').textContent = title;
  els.gone.querySelector('p').textContent = text;
  render();
}

// --- Routing -------------------------------------------------------------------------------------

function go(path, opts) {
  history.pushState(null, '', path);
  route(opts);
}

function route(opts = {}) {
  S.live?.close?.();
  S.queue?.clear?.();
  editing = false;
  dismissed = '';
  disarm();
  confetti.stop();
  menu.close(false);
  const m = location.pathname.match(ID_RE);
  if (m) return openShared(m[1], opts);
  if (location.pathname === '/' && store.last && store.last !== 'private') {
    history.replaceState(null, '', `/b/${store.last}`);
    return openShared(store.last, opts);
  }
  if (location.pathname !== '/' && location.pathname !== '/mine') history.replaceState(null, '', '/');
  S = { kind: 'private', board: loadPrivate() };
  store.last = 'private';
  render();
}

addEventListener('popstate', () => route());
route();
