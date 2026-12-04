import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const widgetSource = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'live-summary.js'), 'utf8');

class FakeClassList {
  constructor() {
    this.set = new Set();
  }
  add(...names) {
    names.forEach((n) => this.set.add(n));
  }
  remove(...names) {
    names.forEach((n) => this.set.delete(n));
  }
  toggle(name, force) {
    const add = force === undefined ? !this.set.has(name) : Boolean(force);
    if (add) this.set.add(name);
    else this.set.delete(name);
    return add;
  }
  contains(name) {
    return this.set.has(name);
  }
}

class FakeElement {
  constructor(tagName, doc, id = '') {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = doc;
    this.id = id;
    this.children = [];
    this.parentNode = null;
    this.classList = new FakeClassList();
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this._text = '';
    this.hidden = false;
    this.value = 0;
    this.popoverOpen = false;
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => c.textContent).join('');
  }
  appendChild(node) {
    if (node.nodeType === 11) {
      for (const child of [...node.children]) this.appendChild(child);
      node.children = [];
      return node;
    }
    node.remove();
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  click(extra = {}) {
    for (const handler of this.listeners.get('click') || []) {
      handler({ target: this, ...extra });
    }
  }
  matches(selector) {
    if (selector === ':popover-open') return this.popoverOpen;
    return false;
  }
  showPopover() {
    this.popoverOpen = true;
  }
  hidePopover() {
    this.popoverOpen = false;
  }
  scrollIntoView() {}
}

function createWidgetHarness({ withSpeech = true } = {}) {
  const ids = [
    'live-summary-btn',
    'live-summary-popover',
    'live-summary-card',
    'ls-header',
    'ls-state-badge',
    'ls-pip-btn',
    'ls-close-btn',
    'ls-player',
    'ls-wins',
    'ls-losses',
    'ls-draws',
    'ls-caption',
    'ls-progress',
    'ls-notice',
    'ls-play-btn',
    'ls-play-icon',
    'ls-play-label',
    'ls-replay-btn',
    'ls-stop-btn',
    'ls-share-btn',
  ];

  const doc = {
    hidden: false,
    querySelectorAll: () => [],
    createElement(tag) {
      return new FakeElement(tag, doc);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text), parentNode: null, remove() {} };
    },
    createDocumentFragment() {
      const frag = new FakeElement('#fragment', doc);
      frag.nodeType = 11;
      return frag;
    },
    addEventListener() {},
  };

  const byId = new Map();
  for (const id of ids) {
    const tag = id === 'ls-progress' ? 'progress' : id.includes('btn') ? 'button' : 'div';
    byId.set(id, new FakeElement(tag, doc, id));
  }
  byId.get('live-summary-popover').appendChild(byId.get('live-summary-card'));
  doc.getElementById = (id) => byId.get(id) || null;
  doc.body = new FakeElement('body', doc);

  const windowListeners = new Map();
  const utterances = [];
  let cancelCount = 0;

  const synth = {
    speaking: false,
    paused: false,
    getVoices: () => [{ lang: 'ar-SA', name: 'Arabic Test Voice', localService: true }],
    addEventListener() {},
    speak(utterance) {
      utterances.push(utterance);
      this.speaking = true;
      utterance.onstart?.();
    },
    cancel() {
      cancelCount += 1;
      this.speaking = false;
    },
    pause() {
      this.paused = true;
    },
    resume() {
      this.paused = false;
    },
  };

  const win = {
    isSecureContext: true,
    addEventListener(type, handler) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(handler);
    },
    dispatchEvent(event) {
      for (const handler of windowListeners.get(event.type) || []) handler(event);
    },
  };
  if (withSpeech) win.speechSynthesis = synth;
  win.window = win;
  win.top = win;
  win.self = win;

  class FakeUtterance {
    constructor(text) {
      this.text = text;
    }
  }
  class FakeCustomEvent {
    constructor(type, options = {}) {
      this.type = type;
      this.detail = options.detail;
    }
  }

  const copied = [];
  const sandbox = {
    window: win,
    document: doc,
    navigator: { clipboard: { writeText: async (t) => copied.push(t) } },
    SpeechSynthesisUtterance: FakeUtterance,
    CustomEvent: FakeCustomEvent,
    Intl,
    performance,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    console,
  };

  vm.runInNewContext(widgetSource, sandbox, { filename: 'live-summary.js' });

  return {
    el: (id) => byId.get(id),
    win,
    synth,
    utterances,
    copied,
    get cancelCount() {
      return cancelCount;
    },
    emitStats(data) {
      win.dispatchEvent(new FakeCustomEvent('cr:stats-loaded', { detail: data }));
    },
  };
}

const SAMPLE_STATS = {
  tag: '#2PP',
  name: 'Super Player',
  wins: 750,
  losses: 250,
  draws: 50,
  totalBattles: 1050,
  winRate: 75,
  summary: 'عدد مرات الفوز 750 مرة ، وعدد مرات الخسارة 250 مرة.',
};

test('live summary widget opens backdrop-free popover, speaks Arabic, highlights words in real time, and cleans up', async (t) => {
  const h = createWidgetHarness();
  t.after(() => h.el('ls-close-btn').click());

  h.emitStats(SAMPLE_STATS);
  assert.equal(h.el('ls-wins').textContent, '750');
  assert.equal(h.el('ls-losses').textContent, '250');
  assert.equal(h.el('ls-draws').textContent, '50');

  // Click the main button: opens popover and starts speech synchronously.
  h.el('live-summary-btn').click();
  assert.equal(h.el('live-summary-popover').popoverOpen, true);
  assert.equal(h.el('live-summary-btn').getAttribute('aria-expanded'), 'true');
  assert.equal(h.utterances.length, 1);

  const u1 = h.utterances[0];
  assert.equal(u1.text, SAMPLE_STATS.summary);
  assert.equal(u1.lang, 'ar-SA');
  assert.equal(h.el('ls-state-badge').textContent, 'يتحدث الآن');
  assert.equal(h.el('live-summary-card').classList.contains('is-speaking'), true);

  const wordSpans = h.el('ls-caption').children.filter((c) => c.nodeType === 1);
  assert.equal(wordSpans.length, SAMPLE_STATS.summary.trim().split(/\s+/).length);
  assert.equal(wordSpans[0].textContent, 'عدد');

  // Simulate real-time word boundary at "750" (index of '750' in summary).
  const index750 = SAMPLE_STATS.summary.indexOf('750');
  u1.onboundary({ name: 'word', charIndex: index750 });
  const activeSpan = wordSpans.find((s) => s.classList.contains('is-current'));
  assert.equal(activeSpan.textContent, '750');
  assert.ok(h.el('ls-progress').value > 0 && h.el('ls-progress').value < 100);

  // Pause & resume.
  h.el('ls-play-btn').click();
  assert.equal(h.synth.paused, true);
  assert.equal(h.el('ls-state-badge').textContent, 'متوقف مؤقتاً');
  h.el('ls-play-btn').click();
  assert.equal(h.synth.paused, false);
  assert.equal(h.el('ls-state-badge').textContent, 'يتحدث الآن');

  // Finish speaking -> 100% progress and all words marked read.
  u1.onend();
  assert.equal(h.el('ls-progress').value, 100);
  assert.equal(h.el('ls-state-badge').textContent, 'انتهى الملخص');
  assert.ok(wordSpans.every((s) => s.classList.contains('is-read')));

  // Replay then live-update stats: stale speech cancelled, caption updated in real time.
  h.el('ls-replay-btn').click();
  assert.equal(h.utterances.length, 2);
  const cancelsBeforeUpdate = h.cancelCount;
  h.emitStats({ ...SAMPLE_STATS, wins: 800, summary: 'عدد مرات الفوز 800 مرة.' });
  assert.equal(h.cancelCount, cancelsBeforeUpdate + 1);
  assert.equal(h.el('ls-wins').textContent, '800');
  assert.match(h.el('ls-caption').textContent, /800/);
  assert.equal(h.el('ls-state-badge').textContent, 'جاهز');

  // Copy/share summary text.
  h.el('ls-share-btn').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.copied.length, 1);
  assert.match(h.copied[0], /Super Player \(#2PP\)/);
  assert.match(h.copied[0], /800/);

  // Close stops audio and hides popup.
  h.el('ls-replay-btn').click();
  const cancelsBeforeClose = h.cancelCount;
  h.el('ls-close-btn').click();
  assert.equal(h.cancelCount, cancelsBeforeClose + 1);
  assert.equal(h.el('live-summary-popover').popoverOpen, false);
  assert.equal(h.el('live-summary-btn').getAttribute('aria-expanded'), 'false');
});

test('live summary widget degrades gracefully when Web Speech API is unavailable', (t) => {
  const h = createWidgetHarness({ withSpeech: false });
  t.after(() => h.el('ls-close-btn').click());
  h.emitStats(SAMPLE_STATS);
  h.el('live-summary-btn').click();

  assert.equal(h.el('live-summary-popover').popoverOpen, true);
  assert.equal(h.utterances.length, 0);
  assert.equal(h.el('ls-notice').hidden, false);
  assert.match(h.el('ls-notice').textContent, /لا يدعم القراءة الصوتية/);
  assert.match(h.el('ls-caption').textContent, /750/);
});
