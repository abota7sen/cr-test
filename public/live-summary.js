(() => {
  'use strict';

  const triggerBtn = document.getElementById('live-summary-btn');
  const host = document.getElementById('live-summary-popover');
  const card = document.getElementById('live-summary-card');
  if (!triggerBtn || !host || !card) return;

  const els = {
    header: document.getElementById('ls-header'),
    stateBadge: document.getElementById('ls-state-badge'),
    pipBtn: document.getElementById('ls-pip-btn'),
    closeBtn: document.getElementById('ls-close-btn'),
    player: document.getElementById('ls-player'),
    wins: document.getElementById('ls-wins'),
    losses: document.getElementById('ls-losses'),
    draws: document.getElementById('ls-draws'),
    caption: document.getElementById('ls-caption'),
    progress: document.getElementById('ls-progress'),
    notice: document.getElementById('ls-notice'),
    playBtn: document.getElementById('ls-play-btn'),
    playIcon: document.getElementById('ls-play-icon'),
    playLabel: document.getElementById('ls-play-label'),
    replayBtn: document.getElementById('ls-replay-btn'),
    stopBtn: document.getElementById('ls-stop-btn'),
    shareBtn: document.getElementById('ls-share-btn'),
  };

  const supportsPopover = typeof host.showPopover === 'function';
  // Document PiP requires a secure context and a top-level window (blocked inside iframes).
  const supportsPiP =
    'documentPictureInPicture' in window && window.isSecureContext && window.top === window.self;
  const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;

  const numberFormatter = new Intl.NumberFormat('ar-u-nu-latn');

  let latestData = null;
  let currentText = '';
  let wordSpans = [];
  let wordRanges = [];
  let activeWordIndex = -1;

  let isOpen = false;
  let playState = 'idle'; // 'idle' | 'speaking' | 'paused' | 'ended'
  let speechGeneration = 0;
  let pipWindow = null;

  let voices = [];
  let warnedMissingArabicVoice = false;
  let persistentNotice = '';
  let noticeTimer = null;

  // Real-time progress fallback for engines that do not emit `onboundary` events.
  let progressTimer = null;
  let lastBoundaryAt = 0;
  let accumulatedSpeechMs = 0;
  let lastResumeAt = 0;

  if (!supportsPopover) {
    host.hidden = true;
  }
  if (supportsPiP) {
    els.pipBtn.hidden = false;
  }

  function loadVoices() {
    if (!synth) return;
    voices = synth.getVoices() || [];
  }

  if (synth) {
    loadVoices();
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', loadVoices);
    } else {
      synth.onvoiceschanged = loadVoices;
    }
  }

  function pickArabicVoice() {
    if (!voices.length) loadVoices();
    const arabic = voices.filter((v) => /^ar([-_]|$)/i.test(v.lang));
    return (
      arabic.find((v) => /^ar-IQ/i.test(v.lang)) ||
      arabic.find((v) => /^ar-SA/i.test(v.lang) && v.localService) ||
      arabic.find((v) => v.localService) ||
      arabic[0] ||
      null
    );
  }

  function setNotice(text, { transient = false } = {}) {
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = null;
    }

    if (!transient) persistentNotice = text || '';
    const message = text || persistentNotice;

    els.notice.textContent = message;
    els.notice.hidden = !message;

    if (transient && message) {
      noticeTimer = setTimeout(() => {
        els.notice.textContent = persistentNotice;
        els.notice.hidden = !persistentNotice;
      }, 2500);
    }
  }

  function setPlayState(next) {
    playState = next;
    card.classList.toggle('is-speaking', next === 'speaking');
    card.classList.toggle('is-paused', next === 'paused');

    const labels = {
      idle: { badge: 'جاهز', icon: '▶', button: 'تشغيل' },
      speaking: { badge: 'يتحدث الآن', icon: '⏸', button: 'إيقاف مؤقت' },
      paused: { badge: 'متوقف مؤقتاً', icon: '▶', button: 'متابعة' },
      ended: { badge: 'انتهى الملخص', icon: '▶', button: 'تشغيل مجدداً' },
    };
    const ui = labels[next] || labels.idle;
    els.stateBadge.textContent = ui.badge;
    els.playIcon.textContent = ui.icon;
    els.playLabel.textContent = ui.button;
  }

  function tokenizeWords(text) {
    const ranges = [];
    const pattern = /\S+/g;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      ranges.push({ word: match[0], start: match.index, end: match.index + match[0].length });
    }
    return ranges;
  }

  function clearHighlights() {
    for (const span of wordSpans) {
      span.classList.remove('is-read', 'is-current');
    }
    activeWordIndex = -1;
  }

  function markAllRead() {
    for (const span of wordSpans) {
      span.classList.remove('is-current');
      span.classList.add('is-read');
    }
    activeWordIndex = wordSpans.length - 1;
  }

  function highlightAt(charIndex) {
    if (!wordRanges.length) return;

    let target = wordRanges.findIndex((range) => charIndex < range.end);
    if (target === -1) target = wordRanges.length - 1;

    if (target === activeWordIndex) {
      const pct = Math.min(99, Math.round((charIndex / Math.max(1, currentText.length)) * 100));
      els.progress.value = pct;
      return;
    }

    for (let i = 0; i < wordSpans.length; i++) {
      const span = wordSpans[i];
      span.classList.toggle('is-read', i < target);
      span.classList.toggle('is-current', i === target);
    }
    activeWordIndex = target;

    const activeSpan = wordSpans[target];
    if (activeSpan && typeof activeSpan.scrollIntoView === 'function') {
      activeSpan.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }

    els.progress.value = Math.min(99, Math.round((charIndex / Math.max(1, currentText.length)) * 100));
  }

  function renderCaption() {
    const doc = card.ownerDocument;
    els.caption.textContent = '';
    wordRanges = tokenizeWords(currentText);
    wordSpans = [];
    activeWordIndex = -1;

    const fragment = doc.createDocumentFragment();
    wordRanges.forEach((range, index) => {
      const span = doc.createElement('span');
      span.className = 'ls-word';
      span.textContent = range.word;
      fragment.appendChild(span);
      if (index < wordRanges.length - 1) {
        fragment.appendChild(doc.createTextNode(' '));
      }
      wordSpans.push(span);
    });

    els.caption.appendChild(fragment);
    els.progress.value = 0;
  }

  function getElapsedSpeechMs(now = performance.now()) {
    return accumulatedSpeechMs + (playState === 'speaking' ? now - lastResumeAt : 0);
  }

  function stopProgressTimer() {
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
  }

  function startProgressTimer(generation) {
    stopProgressTimer();
    // ~13.5 characters/second is a natural Arabic speaking pace at rate=1.
    const estimatedDurationMs = Math.max(1800, (currentText.length / 13.5) * 1000);

    progressTimer = setInterval(() => {
      if (generation !== speechGeneration || playState !== 'speaking') return;
      // Prefer genuine `onboundary` events whenever the engine provides them.
      if (performance.now() - lastBoundaryAt < 800) return;

      const ratio = Math.min(0.94, getElapsedSpeechMs() / estimatedDurationMs);
      highlightAt(Math.floor(ratio * currentText.length));
    }, 140);
  }

  function stopSpeech({ resetProgress = true, state = 'idle' } = {}) {
    speechGeneration += 1;
    stopProgressTimer();
    accumulatedSpeechMs = 0;
    if (synth) synth.cancel();
    setPlayState(state);
    if (resetProgress) {
      clearHighlights();
      els.progress.value = 0;
    }
  }

  /** Must be callable synchronously from a user gesture (Safari/iOS requirement). */
  function speakFromStart() {
    if (!latestData) return;

    if (!synth || typeof SpeechSynthesisUtterance !== 'function') {
      setNotice('متصفحك لا يدعم القراءة الصوتية (Web Speech API). يمكنك قراءة الملخص أو نسخه.');
      return;
    }

    loadVoices();
    const voice = pickArabicVoice();
    if (!voice && voices.length > 0 && !warnedMissingArabicVoice) {
      warnedMissingArabicVoice = true;
      setNotice('لم يُعثر على صوت عربي مثبّت في جهازك؛ جودة النطق تعتمد على أصوات نظامك.', { transient: true });
    }

    stopSpeech({ resetProgress: true });
    if (!currentText) return;

    const generation = speechGeneration;
    const utterance = new SpeechSynthesisUtterance(currentText);
    if (voice) utterance.voice = voice;
    utterance.lang = voice ? voice.lang : 'ar-SA';
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = 1;

    lastBoundaryAt = 0;
    accumulatedSpeechMs = 0;
    lastResumeAt = performance.now();

    utterance.onstart = () => {
      if (generation !== speechGeneration) return;
      lastResumeAt = performance.now();
      setPlayState('speaking');
      startProgressTimer(generation);
    };

    utterance.onboundary = (event) => {
      if (generation !== speechGeneration) return;
      if (event.name && event.name !== 'word' && event.name !== 'sentence') return;
      lastBoundaryAt = performance.now();
      highlightAt(typeof event.charIndex === 'number' ? event.charIndex : 0);
    };

    utterance.onend = () => {
      if (generation !== speechGeneration) return;
      stopProgressTimer();
      markAllRead();
      els.progress.value = 100;
      setPlayState('ended');
    };

    utterance.onerror = (event) => {
      if (generation !== speechGeneration) return;
      stopProgressTimer();
      setPlayState('idle');
      if (event.error !== 'canceled' && event.error !== 'interrupted') {
        setNotice('تعذر تشغيل الصوت في هذا المتصفح. جرّب Chrome أو Edge أو تحقق من أصوات النظام.', {
          transient: true,
        });
      }
    };

    setPlayState('speaking');
    startProgressTimer(generation);
    synth.speak(utterance);
  }

  function togglePlay() {
    if (!synth) {
      setNotice('متصفحك لا يدعم القراءة الصوتية (Web Speech API).', { transient: true });
      return;
    }

    if (playState === 'speaking') {
      accumulatedSpeechMs = getElapsedSpeechMs();
      synth.pause();
      stopProgressTimer();
      setPlayState('paused');
      return;
    }

    if (playState === 'paused') {
      lastResumeAt = performance.now();
      lastBoundaryAt = 0;
      synth.resume();
      setPlayState('speaking');
      startProgressTimer(speechGeneration);
      return;
    }

    speakFromStart();
  }

  function showHostPopover() {
    if (supportsPopover) {
      if (!host.matches(':popover-open')) host.showPopover();
    } else {
      host.hidden = false;
      host.classList.add('is-fallback-open');
    }
  }

  function hideHostPopover() {
    if (supportsPopover) {
      if (host.matches(':popover-open')) host.hidePopover();
    } else {
      host.hidden = true;
      host.classList.remove('is-fallback-open');
    }
  }

  function openWidget({ autoSpeak = true } = {}) {
    if (!latestData) return;
    isOpen = true;
    triggerBtn.setAttribute('aria-expanded', 'true');
    showHostPopover();
    setNotice('');
    if (autoSpeak) speakFromStart();
  }

  function closeWidget() {
    isOpen = false;
    triggerBtn.setAttribute('aria-expanded', 'false');
    stopSpeech();
    if (pipWindow && !pipWindow.closed) {
      pipWindow.close();
    }
    hideHostPopover();
  }

  function updatePipButton() {
    const inPip = Boolean(pipWindow);
    els.pipBtn.title = inPip ? 'إعادة النافذة إلى الصفحة' : 'فتح كنافذة عائمة مستقلة (PiP)';
    els.pipBtn.setAttribute('aria-label', els.pipBtn.title);
  }

  async function openPipWindow() {
    if (pipWindow && !pipWindow.closed) {
      pipWindow.close();
      return;
    }

    if (!supportsPiP) {
      setNotice('نافذة PiP المستقلة تحتاج فتح الصفحة في تبويب مباشر عبر Chrome أو Edge.', { transient: true });
      return;
    }

    try {
      // Must run inside the button click handler to retain transient user activation.
      const win = await window.documentPictureInPicture.requestWindow({
        width: 340,
        height: 250,
        preferInitialWindowPlacement: true,
      });
      pipWindow = win;

      const pipDoc = win.document;
      pipDoc.documentElement.lang = 'ar';
      pipDoc.documentElement.dir = 'rtl';
      pipDoc.title = 'ملخص كلاش رويال المباشر';

      for (const node of document.querySelectorAll('link[rel="stylesheet"], style')) {
        pipDoc.head.appendChild(node.cloneNode(true));
      }

      pipDoc.body.className = 'pip-mode';
      pipDoc.body.appendChild(card);
      hideHostPopover();
      updatePipButton();

      win.addEventListener(
        'pagehide',
        () => {
          host.appendChild(card);
          pipWindow = null;
          updatePipButton();
          if (isOpen) {
            showHostPopover();
          } else {
            stopSpeech();
          }
        },
        { once: true },
      );
    } catch {
      pipWindow = null;
      setNotice('تعذر فتح نافذة PiP المستقلة هنا؛ ستبقى النافذة العائمة داخل الصفحة بدون خلفية حاجبة.', {
        transient: true,
      });
    }
  }

  function buildShareText() {
    if (!latestData) return '';
    const header = latestData.name
      ? `${latestData.name} (${latestData.tag || ''})`.replace(' ()', '')
      : latestData.tag || 'Clash Royale';
    return `${header}\n${currentText}`;
  }

  async function copyTextFallback(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    if (!ok) throw new Error('copy failed');
  }

  async function shareSummary() {
    const text = buildShareText();
    if (!text) return;

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'ملخص كلاش رويال', text });
        setNotice('تم إرسال الملخص.', { transient: true });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }

    try {
      await copyTextFallback(text);
      setNotice('تم نسخ الملخص إلى الحافظة.', { transient: true });
    } catch {
      setNotice('تعذر النسخ تلقائياً؛ يمكنك تحديد نص الملخص ونسخه يدوياً.', { transient: true });
    }
  }

  function setData(data) {
    if (!data || typeof data !== 'object') return;
    const wasActive = playState === 'speaking' || playState === 'paused';
    if (wasActive) stopSpeech();

    latestData = data;
    const displayName = data.name ? `${data.name} · ${data.tag || ''}` : data.tag || '';
    els.player.textContent = displayName.trim();
    els.wins.textContent = numberFormatter.format(data.wins || 0);
    els.losses.textContent = numberFormatter.format(data.losses || 0);
    els.draws.textContent = numberFormatter.format(data.draws || 0);

    currentText =
      typeof data.summary === 'string' && data.summary.trim()
        ? data.summary.trim()
        : `عدد مرات الفوز ${data.wins || 0} ، وعدد مرات الخسارة ${data.losses || 0} ، والتعادل ${data.draws || 0}.`;

    renderCaption();
    setPlayState('idle');
    if (isOpen && wasActive) {
      setNotice('تم تحديث الأرقام في الوقت الفعلي — اضغط تشغيل لسماع الملخص الجديد.', { transient: true });
    }
  }

  function enableHeaderDragging() {
    let drag = null;

    els.header.addEventListener('pointerdown', (event) => {
      if (pipWindow || event.button !== 0 || event.target.closest('button')) return;
      const rect = host.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        width: rect.width,
        height: rect.height,
      };
      host.classList.add('is-dragged');
      els.header.setPointerCapture(event.pointerId);
      event.preventDefault();
    });

    els.header.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const maxLeft = Math.max(8, window.innerWidth - drag.width - 8);
      const maxTop = Math.max(8, window.innerHeight - drag.height - 8);
      const left = Math.min(maxLeft, Math.max(8, event.clientX - drag.offsetX));
      const top = Math.min(maxTop, Math.max(8, event.clientY - drag.offsetY));
      host.style.left = `${Math.round(left)}px`;
      host.style.top = `${Math.round(top)}px`;
    });

    const endDrag = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (els.header.hasPointerCapture(event.pointerId)) {
        els.header.releasePointerCapture(event.pointerId);
      }
      drag = null;
    };

    els.header.addEventListener('pointerup', endDrag);
    els.header.addEventListener('pointercancel', endDrag);
  }

  // --- Wire events ---
  triggerBtn.addEventListener('click', () => {
    // Synchronous call inside user gesture so mobile Safari allows speech audio.
    openWidget({ autoSpeak: true });
  });

  els.playBtn.addEventListener('click', togglePlay);
  els.replayBtn.addEventListener('click', speakFromStart);
  els.stopBtn.addEventListener('click', () => stopSpeech());
  els.closeBtn.addEventListener('click', closeWidget);
  els.pipBtn.addEventListener('click', openPipWindow);
  els.shareBtn.addEventListener('click', shareSummary);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen && !pipWindow) {
      closeWidget();
    }
  });

  window.addEventListener('cr:stats-loaded', (event) => setData(event.detail));
  window.addEventListener('cr:stats-loading', () => {
    if (isOpen) {
      stopSpeech();
      els.stateBadge.textContent = 'تحديث البيانات…';
    }
  });

  window.addEventListener('pagehide', () => {
    speechGeneration += 1;
    stopProgressTimer();
    if (synth) synth.cancel();
  });

  if (!synth) {
    persistentNotice = 'القراءة الصوتية غير مدعومة في هذا المتصفح؛ يمكنك قراءة الملخص أو نسخه.';
  }

  enableHeaderDragging();
  setPlayState('idle');
})();
