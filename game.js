// ── Data ──────────────────────────────────────────────────────────────────────
let wordsByLength = {};
let anagramMap = {};
let wordSet = new Set();

// ── State ─────────────────────────────────────────────────────────────────────
const state = {
  chain: [],           // 6 words: lengths 3→4→5→6→7→8
  level: 0,            // 0–5
  tiles: [],           // {id, letter, type:'locked'|'new', placed, removed}
  slots: [],           // [tileId | null, …] — length = current word length
  hintsLeft: 3,        // global hint budget
  levelHints: 0,       // hints used at the current level (resets each level)
  revealedSlots: new Set(), // slot indices locked by hint reveals
  levelComplete: false,
  gameWon: false,
};
const SAVE_KEY = 'word-pyramid-progress-v1';

function saveProgress() {
  if (!state.chain.length || state.gameWon) return;
  localStorage.setItem(SAVE_KEY, JSON.stringify({
    chain: state.chain, level: state.level, tiles: state.tiles,
    slots: state.slots, hintsLeft: state.hintsLeft, levelHints: state.levelHints,
    revealedSlots: [...state.revealedSlots], levelComplete: state.levelComplete,
  }));
}

function loadProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (!saved || !Array.isArray(saved.chain) || saved.chain.length !== 6) return false;
    Object.assign(state, saved, { revealedSlots: new Set(saved.revealedSlots || []) });
    return true;
  } catch (_) {
    localStorage.removeItem(SAVE_KEY);
    return false;
  }
}

function resetProgress() {
  localStorage.removeItem(SAVE_KEY);
  document.getElementById('win-screen').style.display = 'none';
  document.getElementById('game').style.display = 'grid';
  resetState();
  const chain = findChain();
  if (!chain) { alert('No chain found — please reload.'); return; }
  state.chain = chain; setupLevel(0); clearMsg(); render(); saveProgress();
}

// ── Utilities ─────────────────────────────────────────────────────────────────
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Returns the one letter present in `next` but not fully accounted for in `prev`.
function getNewLetter(prev, next) {
  const freq = {};
  for (const c of prev) freq[c] = (freq[c] || 0) + 1;
  for (const c of next) {
    freq[c] = (freq[c] || 0) - 1;
    if (freq[c] < 0) return c;
  }
  return null;
}

function genDistractors(usedLetters, count) {
  const used = new Set(usedLetters);
  const pool = shuffle('abcdefghijklmnopqrstuvwxyz'.split('').filter(c => !used.has(c)));
  return pool.slice(0, count);
}

function getTile(id) {
  return state.tiles.find(t => t.id === id);
}

// ── Word loading ───────────────────────────────────────────────────────────────
async function loadWords() {
  const res = await fetch('engwords.txt');
  const text = await res.text();
  const words = text.split('\n')
    .map(w => w.trim().toLowerCase())
    .filter(w => /^[a-z]{3,8}$/.test(w) && new Set(w).size === w.length);

  for (const word of words) {
    const len = word.length;
    if (!wordsByLength[len]) wordsByLength[len] = [];
    wordsByLength[len].push(word);

    const key = [...word].sort().join('');
    if (!anagramMap[key]) anagramMap[key] = [];
    anagramMap[key].push(word);
    wordSet.add(word);
  }
}

// ── Chain finding ──────────────────────────────────────────────────────────────
function findChain() {
  // Build reachability backwards from length 8 → 3.
  // reach[n] = set of n-letter words that can form a complete chain up to length 8.
  const reach = {};
  for (let l = 3; l <= 8; l++) reach[l] = new Set();
  for (const w of (wordsByLength[8] || [])) reach[8].add(w);

  for (let l = 7; l >= 3; l--) {
    for (const w of (wordsByLength[l] || [])) {
      const s = [...w].sort().join('');
      for (const c of 'abcdefghijklmnopqrstuvwxyz') {
        const key = [...(s + c)].sort().join('');
        const exts = (anagramMap[key] || []).filter(x => x.length === l + 1 && reach[l + 1].has(x));
        if (exts.length > 0) { reach[l].add(w); break; }
      }
    }
  }

  // Pick a random reachable 3-letter word and greedily extend it.
  const starts = shuffle([...reach[3]]);
  for (const start of starts.slice(0, 400)) {
    const chain = [start];
    let cur = start;
    let ok = true;

    for (let l = 3; l < 8 && ok; l++) {
      const s = [...cur].sort().join('');
      const alpha = shuffle([...'abcdefghijklmnopqrstuvwxyz']);
      let next = null;

      for (const c of alpha) {
        const key = [...(s + c)].sort().join('');
        const cands = (anagramMap[key] || []).filter(x => x.length === l + 1 && reach[l + 1].has(x));
        if (cands.length > 0) { next = shuffle([...cands])[0]; break; }
      }

      if (next) { chain.push(next); cur = next; } else { ok = false; }
    }

    if (ok && chain.length === 6) return chain;
  }

  return null;
}

// ── Level setup ────────────────────────────────────────────────────────────────
function setupLevel(level) {
  state.level = level;
  state.levelHints = 0;
  state.revealedSlots = new Set();
  state.levelComplete = false;

  const word = state.chain[level];
  state.slots = new Array(word.length).fill(null);
  state.tiles = [];
  let id = 0;

  if (level === 0) {
    // 6 gray tiles: 3 word letters + 3 distractors (all type 'new')
    const distractors = genDistractors([...word], 3);
    for (const letter of shuffle([...word, ...distractors])) {
      state.tiles.push({ id: id++, letter, type: 'new', placed: false, removed: false });
    }
  } else {
    const prev = state.chain[level - 1];
    const newLetter = getNewLetter(prev, word);

    // Locked (blue) tiles — letters of the previous word, scrambled
    for (const letter of shuffle([...prev])) {
      state.tiles.push({ id: id++, letter, type: 'locked', placed: false, removed: false });
    }

    // New (gray) tiles — 1 correct + 3 distractors
    const distractors = genDistractors([...prev, newLetter], 3);
    for (const letter of shuffle([newLetter, ...distractors])) {
      state.tiles.push({ id: id++, letter, type: 'new', placed: false, removed: false });
    }
  }
  saveProgress();
}

// ── Tile / slot actions ────────────────────────────────────────────────────────
function placeTile(tileId) {
  const tile = getTile(tileId);
  if (!tile || tile.placed || tile.removed) return;

  // Find the first empty, non-revealed slot
  const emptyIdx = state.slots.findIndex((s, i) => s === null && !state.revealedSlots.has(i));
  if (emptyIdx === -1) return;

  state.slots[emptyIdx] = tileId;
  tile.placed = true;
  saveProgress();
  render();

  if (state.slots.every(s => s !== null)) {
    autoCheck();
  }
}

function unplaceSlot(slotIdx) {
  if (state.revealedSlots.has(slotIdx)) return;
  const tileId = state.slots[slotIdx];
  if (tileId === null) return;
  const tile = getTile(tileId);
  if (tile) tile.placed = false;
  state.slots[slotIdx] = null;
  clearMsg();
  saveProgress();
  render();
}

function clearAll() {
  for (let i = 0; i < state.slots.length; i++) {
    if (state.revealedSlots.has(i)) continue;
    const tileId = state.slots[i];
    if (tileId !== null) {
      const tile = getTile(tileId);
      if (tile) tile.placed = false;
      state.slots[i] = null;
    }
  }
  clearMsg();
  saveProgress();
  render();
}

// ── Auto-check ─────────────────────────────────────────────────────────────────
function autoCheck() {
  if (state.levelComplete || state.gameWon) return;

  const word = state.slots.map(id => getTile(id).letter).join('');
  const target = state.chain[state.level];

  if (word === target) {
    animateCorrect();
  } else if (wordSet.has(word)) {
    shakeRow();
    showMsg('Valid word, but not the one!', 'error');
  } else {
    shakeRow();
    showMsg('Not a valid word!', 'error');
  }
}

function animateCorrect() {
  state.levelComplete = true;
  clearMsg();

  const row = document.querySelector('.word-row.active');
  const boxes = row ? [...row.querySelectorAll('.letter-box')] : [];

  boxes.forEach((box, i) => {
    setTimeout(() => {
      box.classList.remove('filled', 'revealed', 'empty');
      box.classList.add('flip-correct');
    }, i * 80);
  });

  setTimeout(handleCorrect, boxes.length * 80 + 550);
}

function handleCorrect() {
  if (state.level === 5) {
    state.gameWon = true;
    showWin();
  } else {
    setupLevel(state.level + 1);
    clearMsg();
    render();
    saveProgress();
  }
}

// ── Hints ──────────────────────────────────────────────────────────────────────
function useHint() {
  if (state.hintsLeft === 0 || state.levelComplete || state.gameWon) return;

  state.hintsLeft--;
  state.levelHints++;

  if (state.levelHints === 1) {
    removeDistractor();
  } else if (state.levelHints === 2) {
    revealPosition(0);
  } else {
    revealPosition(1);
  }

  render();
  saveProgress();
}

function removeDistractor() {
  const word = state.chain[state.level];
  let target;

  if (state.level === 0) {
    // Any tile whose letter is not part of the target word
    const wordSet = new Set([...word]);
    target = state.tiles.find(t => t.type === 'new' && !t.removed && !wordSet.has(t.letter));
    if (!target) target = state.tiles.find(t => t.type === 'new' && !t.removed && !wordSet.has(t.letter));
  } else {
    const correctNew = getNewLetter(state.chain[state.level - 1], word);
    // Among the gray tiles, find one that is NOT the correct new letter
    target = state.tiles.find(t => t.type === 'new' && !t.removed && t.letter !== correctNew);
  }

  if (!target) return;

  if (target.placed) {
    const slotIdx = state.slots.findIndex(id => id === target.id);
    if (slotIdx !== -1 && !state.revealedSlots.has(slotIdx)) {
      state.slots[slotIdx] = null;
    }
  }
  target.removed = true;
}

function revealPosition(pos) {
  const letter = state.chain[state.level][pos];
  state.revealedSlots.add(pos);

  // If the slot already holds the wrong letter, unplace it
  if (state.slots[pos] !== null) {
    const tile = getTile(state.slots[pos]);
    if (tile && tile.letter !== letter) {
      tile.placed = false;
      state.slots[pos] = null;
    } else {
      return; // Already correct — nothing more to do
    }
  }

  // Find an unplaced tile with the right letter
  let tile = state.tiles.find(t => t.letter === letter && !t.placed && !t.removed);

  // If none unplaced, steal from an unrevealed slot
  if (!tile) {
    tile = state.tiles.find(t => t.letter === letter && t.placed && !t.removed);
    if (tile) {
      const oldSlot = state.slots.findIndex(id => id === tile.id);
      if (oldSlot !== -1 && !state.revealedSlots.has(oldSlot)) {
        state.slots[oldSlot] = null;
        tile.placed = false;
      } else {
        tile = null;
      }
    }
  }

  if (tile) {
    state.slots[pos] = tile.id;
    tile.placed = true;
  }
}

// ── Rendering ──────────────────────────────────────────────────────────────────
function render() {
  renderRows();
  renderTiles();
  updateHintBtn();
}

function renderRows() {
  const container = document.getElementById('word-rows');
  container.innerHTML = '';

  for (let lvl = 0; lvl <= 5; lvl++) {
    const wordLen = 3 + lvl;
    const isCompleted = lvl < state.level || (lvl === state.level && state.levelComplete);
    const isActive = lvl === state.level && !state.levelComplete;
    const isFuture = lvl > state.level;

    const row = document.createElement('div');
    row.className = 'word-row' +
      (isCompleted ? ' completed' : '') +
      (isActive    ? ' active'    : '') +
      (isFuture    ? ' future'    : '');

    for (let i = 0; i < wordLen; i++) {
      const box = document.createElement('div');
      box.className = 'letter-box';

      if (isCompleted) {
        box.textContent = state.chain[lvl][i].toUpperCase();
        box.classList.add('filled-complete');
      } else if (isActive) {
        const tileId = state.slots[i];
        if (tileId !== null) {
          box.textContent = getTile(tileId).letter.toUpperCase();
          if (state.revealedSlots.has(i)) {
            box.classList.add('revealed');
          } else {
            box.classList.add('filled');
            box.addEventListener('click', () => unplaceSlot(i));
          }
        } else if (state.revealedSlots.has(i)) {
          box.classList.add('revealed');
        } else {
          box.classList.add('empty');
        }
      } else {
        box.classList.add('empty');
        if (isFuture) box.classList.add('dim');
      }

      row.appendChild(box);
    }

    container.appendChild(row);
  }
}

function renderTiles() {
  const panel = document.getElementById('tile-panel');
  panel.innerHTML = '';

  const locked = state.tiles.filter(t => t.type === 'locked' && !t.removed);
  const newT   = state.tiles.filter(t => t.type === 'new'    && !t.removed);

  if (locked.length > 0) {
    const sec = document.createElement('div');
    sec.className = 'tile-section locked-section';
    locked.forEach(t => sec.appendChild(makeTileEl(t)));
    panel.appendChild(sec);
  }

  if (newT.length > 0) {
    const sec = document.createElement('div');
    sec.className = 'tile-section new-section';
    newT.forEach(t => sec.appendChild(makeTileEl(t)));
    panel.appendChild(sec);
  }
}

function makeTileEl(tile) {
  const el = document.createElement('div');
  el.className = `tile ${tile.type}` + (tile.placed ? ' placed' : '');
  el.textContent = tile.letter.toUpperCase();
  if (!tile.placed) el.addEventListener('click', () => placeTile(tile.id));
  return el;
}

function updateHintBtn() {
  const btn = document.getElementById('hint-btn');
  btn.textContent = `HINT (${state.hintsLeft})`;
  btn.disabled = state.hintsLeft === 0;
  document.getElementById('hints-count').textContent = state.hintsLeft;
}

// ── Messages ───────────────────────────────────────────────────────────────────
function showMsg(text, type = '') {
  const el = document.getElementById('message');
  el.textContent = text;
  el.className = type;
}

function clearMsg() { showMsg(''); }

function shakeRow() {
  const row = document.querySelector('.word-row.active');
  if (!row) return;
  row.classList.remove('shake');
  void row.offsetWidth; // reflow to restart animation
  row.classList.add('shake');
  setTimeout(() => row.classList.remove('shake'), 500);
}

// ── Win screen ─────────────────────────────────────────────────────────────────
function showWin() {
  document.getElementById('game').style.display = 'none';
  const win = document.getElementById('win-screen');
  win.style.display = 'flex';

  document.getElementById('win-chain').innerHTML =
    state.chain.map(w => `<div class="win-word">${w.toUpperCase()}</div>`).join('');
}

// ── Keyboard support ───────────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (state.levelComplete || state.gameWon) return;

  if (e.key === 'Backspace') {
    // Remove last placed, non-revealed tile
    for (let i = state.slots.length - 1; i >= 0; i--) {
      if (state.slots[i] !== null && !state.revealedSlots.has(i)) {
        unplaceSlot(i);
        break;
      }
    }
  } else if (e.key.length === 1 && /[a-zA-Z]/.test(e.key)) {
    const letter = e.key.toLowerCase();
    const tile = state.tiles.find(t => t.letter === letter && !t.placed && !t.removed);
    if (tile) placeTile(tile.id);
  }
});

// ── Bootstrap ──────────────────────────────────────────────────────────────────
function resetState() {
  Object.assign(state, {
    chain: [], level: 0, tiles: [], slots: [],
    hintsLeft: 3, levelHints: 0,
    revealedSlots: new Set(),
    levelComplete: false, gameWon: false,
  });
}

document.getElementById('clear-btn').addEventListener('click', clearAll);
document.getElementById('hint-btn').addEventListener('click', useHint);
document.getElementById('reset-btn').addEventListener('click', resetProgress);
document.getElementById('play-again-btn').addEventListener('click', () => {
  document.getElementById('win-screen').style.display = 'none';
  document.getElementById('game').style.display = 'grid';
  resetState();
  const chain = findChain();
  if (!chain) { alert('No chain found — please reload.'); return; }
  state.chain = chain;
  setupLevel(0);
  clearMsg();
  render();
});

async function init() {
  try {
    await loadWords();
    const chain = findChain();
    if (!chain) {
      document.getElementById('loading').textContent = 'Could not build a word chain. Please reload.';
      return;
    }
    state.chain = chain;
    if (!loadProgress()) setupLevel(0);
    document.getElementById('loading').style.display = 'none';
    document.getElementById('game').style.display = 'grid';
    render();
  } catch (err) {
    document.getElementById('loading').textContent = 'Error loading words: ' + err.message;
  }
}

init();
