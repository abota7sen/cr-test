(() => {
  'use strict';

  const TAG_PATTERN = /^#[0289PYLQGRJCUV]{3,15}$/;
  const numberFormatter = new Intl.NumberFormat('ar-u-nu-latn');
  const percentFormatter = new Intl.NumberFormat('ar-u-nu-latn', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const dateFormatter = new Intl.DateTimeFormat('ar-u-nu-latn', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const els = {
    status: document.getElementById('server-status'),
    statusText: document.getElementById('server-status-text'),
    cidrNotice: document.getElementById('cidr-notice'),
    cidrNoticeText: document.getElementById('cidr-notice-text'),
    demoBanner: document.getElementById('demo-banner'),
    form: document.getElementById('search-form'),
    input: document.getElementById('tag-input'),
    submitBtn: document.getElementById('submit-btn'),
    myAccountBtn: document.getElementById('my-account-btn'),
    errorBox: document.getElementById('error-box'),
    errorTitle: document.getElementById('error-title'),
    errorMessage: document.getElementById('error-message'),
    retryBtn: document.getElementById('retry-btn'),
    emptyState: document.getElementById('empty-state'),
    loadingState: document.getElementById('loading-state'),
    results: document.getElementById('results'),
    playerName: document.getElementById('player-name'),
    playerTag: document.getElementById('player-tag'),
    cacheBadge: document.getElementById('cache-badge'),
    updatedAt: document.getElementById('updated-at'),
    refreshBtn: document.getElementById('refresh-btn'),
    winsValue: document.getElementById('wins-value'),
    lossesValue: document.getElementById('losses-value'),
    threeCrownSub: document.getElementById('three-crown-sub'),
    lossRateSub: document.getElementById('loss-rate-sub'),
    totalBattlesLabel: document.getElementById('total-battles-label'),
    ratioBar: document.getElementById('ratio-bar'),
    barWins: document.getElementById('bar-wins'),
    barLosses: document.getElementById('bar-losses'),
    barDraws: document.getElementById('bar-draws'),
    legendWins: document.getElementById('legend-wins'),
    legendLosses: document.getElementById('legend-losses'),
    legendDraws: document.getElementById('legend-draws'),
    winRateValue: document.getElementById('win-rate-value'),
    drawsValue: document.getElementById('draws-value'),
    totalBattlesValue: document.getElementById('total-battles-value'),
    totalWinRateHint: document.getElementById('total-win-rate-hint'),
  };

  let defaultPlayerTag = null;
  let currentTag = null;
  let activeController = null;
  const elementFrames = new WeakMap();

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function formatNumber(value) {
    return numberFormatter.format(Number(value) || 0);
  }

  function formatPercent(value) {
    return `${percentFormatter.format(Number(value) || 0)}%`;
  }

  /** Mirrors server-side crtag normalization for instant feedback. */
  function normalizeTag(raw) {
    const cleaned = String(raw || '').trim().toUpperCase().replace(/O/g, '0');
    if (!cleaned) return '';
    return cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
  }

  function setStatus(state, text) {
    els.status.classList.remove('status-pending', 'status-ok', 'status-demo', 'status-error');
    els.status.classList.add(`status-${state}`);
    els.statusText.textContent = text;
  }

  function setBusy(isBusy) {
    els.submitBtn.disabled = isBusy;
    els.refreshBtn.disabled = isBusy;
    els.refreshBtn.classList.toggle('is-spinning', isBusy);
  }

  function showError(title, message) {
    els.errorTitle.textContent = title;
    els.errorMessage.textContent = message;
    els.errorBox.hidden = false;
  }

  function clearError() {
    els.errorBox.hidden = true;
    els.input.removeAttribute('aria-invalid');
  }

  function syncUrl(tag) {
    const url = new URL(window.location.href);
    if (tag) {
      url.searchParams.set('tag', tag);
    } else {
      url.searchParams.delete('tag');
    }
    window.history.replaceState({}, '', url);
  }

  function animateNumber(element, target, formatter = formatNumber) {
    const previousFrame = elementFrames.get(element);
    if (previousFrame) cancelAnimationFrame(previousFrame);

    if (reduceMotion || !Number.isFinite(target) || target === 0) {
      element.textContent = formatter(target);
      return;
    }

    const duration = 550;
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = formatter(Math.round(target * eased));
      if (progress < 1) {
        elementFrames.set(element, requestAnimationFrame(step));
      } else {
        elementFrames.delete(element);
      }
    };
    element.textContent = formatter(0);
    elementFrames.set(element, requestAnimationFrame(step));
  }

  function renderStats(data) {
    els.playerName.textContent = data.name || 'لاعب كلاش رويال';
    els.playerTag.textContent = data.tag || currentTag || '';

    animateNumber(els.winsValue, data.wins);
    animateNumber(els.lossesValue, data.losses);
    animateNumber(els.drawsValue, data.draws);
    animateNumber(els.totalBattlesValue, data.totalBattles);

    els.winRateValue.textContent = formatPercent(data.winRate);
    els.threeCrownSub.textContent = `منها ${formatNumber(data.threeCrownWins)} فوز بثلاث تيجان`;

    const lossRate = data.decisiveBattles > 0 ? (data.losses / data.decisiveBattles) * 100 : 0;
    els.lossRateSub.textContent = `${formatPercent(lossRate)} من المعارك المحسومة`;

    const total = data.totalBattles || 0;
    const winShare = total > 0 ? (data.wins / total) * 100 : 0;
    const lossShare = total > 0 ? (data.losses / total) * 100 : 0;
    const drawShare = total > 0 ? (data.draws / total) * 100 : 0;

    els.barWins.style.width = `${winShare}%`;
    els.barLosses.style.width = `${lossShare}%`;
    els.barDraws.style.width = `${drawShare}%`;
    els.ratioBar.setAttribute(
      'aria-label',
      `فوز ${formatPercent(winShare)}، خسارة ${formatPercent(lossShare)}، تعادل ${formatPercent(drawShare)}`,
    );

    els.legendWins.textContent = formatPercent(winShare);
    els.legendLosses.textContent = formatPercent(lossShare);
    els.legendDraws.textContent = formatPercent(drawShare);

    els.totalBattlesLabel.textContent = `${formatNumber(total)} معركة مسجلة`;
    els.totalWinRateHint.textContent = `نسبة الفوز من الإجمالي: ${formatPercent(data.totalWinRate)}`;

    els.cacheBadge.hidden = !data.cached;
    const fetchedDate = new Date(data.fetchedAt);
    els.updatedAt.textContent = Number.isNaN(fetchedDate.getTime())
      ? ''
      : `آخر جلب: ${dateFormatter.format(fetchedDate)}`;

    if (data.source === 'demo') {
      els.demoBanner.hidden = false;
    }

    els.results.hidden = false;
  }

  async function fetchStats(rawTag, { refresh = false } = {}) {
    clearError();
    const tag = normalizeTag(rawTag);

    if (!TAG_PATTERN.test(tag)) {
      els.input.setAttribute('aria-invalid', 'true');
      showError(
        'وسم اللاعب غير صالح',
        'أدخل 3 أحرف أو أكثر من الأحرف المسموحة (0289PYLQGRJCUV) بعد علامة #. ملاحظة: الحرف O يُحوّل تلقائياً إلى الرقم 0.',
      );
      els.input.focus();
      return;
    }

    els.input.value = tag;
    currentTag = tag;

    if (activeController) activeController.abort();
    const controller = new AbortController();
    activeController = controller;

    els.emptyState.hidden = true;
    els.results.hidden = true;
    els.loadingState.hidden = false;
    setBusy(true);
    window.dispatchEvent(new CustomEvent('cr:stats-loading', { detail: { tag } }));

    try {
      const params = new URLSearchParams({ tag });
      if (refresh) params.set('refresh', '1');

      const response = await fetch(`/api/player-stats?${params.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const message = payload?.error?.message || `فشل الطلب برمز الحالة ${response.status}.`;
        throw new Error(message);
      }

      if (controller.signal.aborted) return;
      renderStats(payload);
      syncUrl(tag);
      window.dispatchEvent(new CustomEvent('cr:stats-loaded', { detail: payload }));
    } catch (err) {
      if (err.name === 'AbortError' || controller.signal.aborted) return;
      els.results.hidden = true;
      els.emptyState.hidden = false;
      showError('تعذر جلب الإحصائيات', err.message);
    } finally {
      // Only clear loading state if this is still the latest request.
      if (activeController === controller) {
        activeController = null;
        els.loadingState.hidden = true;
        setBusy(false);
      }
    }
  }

  async function loadServerHealth() {
    try {
      const response = await fetch('/api/health', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('health check failed');
      const health = await response.json();

      if (health.demoMode) {
        setStatus('demo', 'وضع تجريبي');
        els.demoBanner.hidden = false;
      } else if (health.tokenConfigured) {
        setStatus('ok', 'الخادم جاهز');
      } else {
        setStatus('error', 'المفتاح غير مضبوط');
      }

      if (Array.isArray(health.allowedCidrs) && health.allowedCidrs.length > 0 && !health.demoMode) {
        els.cidrNoticeText.textContent =
          `مفتاح الـ API الحالي يقبل الطلبات من (${health.allowedCidrs.join('، ')}) فقط. ` +
          'إذا كان خادمك يعمل من عنوان IP مختلف فسيرفض Supercell الطلب برمز 403.';
        els.cidrNotice.hidden = false;
      }

      if (health.defaultPlayerTag) {
        defaultPlayerTag = health.defaultPlayerTag;
        els.myAccountBtn.hidden = false;
      }
    } catch {
      setStatus('error', 'تعذر الوصول للخادم');
    }
  }

  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    fetchStats(els.input.value);
  });

  els.input.addEventListener('input', () => {
    els.input.removeAttribute('aria-invalid');
  });

  els.refreshBtn.addEventListener('click', () => {
    if (currentTag) fetchStats(currentTag, { refresh: true });
  });

  els.retryBtn.addEventListener('click', () => {
    if (currentTag || els.input.value) {
      fetchStats(currentTag || els.input.value, { refresh: true });
    }
  });

  els.myAccountBtn.addEventListener('click', () => {
    if (defaultPlayerTag) {
      els.input.value = defaultPlayerTag;
      fetchStats(defaultPlayerTag);
    }
  });

  async function init() {
    await loadServerHealth();

    const urlTag = new URLSearchParams(window.location.search).get('tag');
    const initialTag = urlTag || defaultPlayerTag;
    if (initialTag) {
      els.input.value = normalizeTag(initialTag);
      await fetchStats(initialTag);
    } else {
      els.input.focus();
    }
  }

  init();
})();
