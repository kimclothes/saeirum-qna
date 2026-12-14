'use strict';

/* 발표자 슬라이드 화면 — 4개 문항 모두 멘티미터 스타일 실시간 워드클라우드 */
(function () {
  const $ = (id) => document.getElementById(id);

  const VIEW_CLOUD = 'cloud';
  const VIEW_CARDS = 'cards';
  const CLOUD_LIMIT = 40;

  const state = {
    questions: [],
    current: 0,
    counts: {},
    total: 0,
    responses: [],
    keywordsByQuestion: {},
    view: VIEW_CLOUD
  };

  let source = null;
  let pollTimer = null;
  let newIdTimer = null;
  let lastNewId = null;
  let lastSignature = null;

  /* ------------------------------------------------------------ utils */

  const splitKeywords = (text) =>
    String(text || '')
      .split(/[,，、·・\/|;:\n\r\t#]+/)
      .map((s) => s.replace(/[.!?~…"'`]+$/u, '').trim())
      .filter(Boolean);

  function timeLabel(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }

  function toast(message) {
    const box = $('toast');
    box.textContent = message;
    box.hidden = false;
    requestAnimationFrame(() => box.classList.add('show'));
    clearTimeout(box._timer);
    box._timer = setTimeout(() => {
      box.classList.remove('show');
      setTimeout(() => (box.hidden = true), 220);
    }, 2400);
  }

  async function api(url, options) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || '요청을 처리하지 못했습니다.');
    return data;
  }

  const clamp = (min, value, max) => Math.min(max, Math.max(min, value));

  /* ------------------------------------------------------------- data */

  function currentQuestion() {
    return state.questions[state.current] || state.questions[0] || null;
  }

  function keywordsFor(questionId) {
    const list = state.keywordsByQuestion[questionId] || [];
    return list.slice(0, CLOUD_LIMIT);
  }

  function responsesForCurrent() {
    const q = currentQuestion();
    if (!q) return [];
    return state.responses
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.questionId === q.id)
      .sort((a, b) => b.i - a.i) // 최근 응답이 앞
      .map(({ r }) => r);
  }

  function applyKeywords(payload) {
    if (payload && payload.keywordsByQuestion) {
      state.keywordsByQuestion = { ...payload.keywordsByQuestion };
      return;
    }
    const q = currentQuestion();
    if (payload && Array.isArray(payload.keywords) && q) {
      state.keywordsByQuestion = { ...state.keywordsByQuestion, [q.id]: payload.keywords };
    }
  }

  /* ------------------------------------------------------------ cloud */

  const PALETTE = [
    '#7dd3fc', '#5eead4', '#f9a8d4', '#fda4af', '#c4b5fd',
    '#fcd34d', '#6ee7b7', '#f0abfc', '#93c5fd', '#fbbf24',
    '#a7f3d0', '#fca5a5', '#a5b4fc', '#67e8f9', '#fde68a',
    '#86efac', '#fbcfe8', '#c7d2fe', '#fdba74', '#99f6e4'
  ];

  const cloudNodes = new Map(); // keyword(lower) -> { el, textEl, badgeEl, count, keyword }
  const wordColors = new Map(); // keyword(lower) -> color
  const colorUse = new Map(); // color -> 사용 횟수
  let tipTimer = null;

  function hashString(text) {
    let hash = 5381;
    for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
    return hash;
  }

  function colorFor(keyword) {
    const key = keyword.toLowerCase();
    if (wordColors.has(key)) return wordColors.get(key);

    const start = hashString(key) % PALETTE.length;
    let best = PALETTE[start];
    let bestUse = Infinity;
    for (let i = 0; i < PALETTE.length; i += 1) {
      const color = PALETTE[(start + i) % PALETTE.length];
      const used = colorUse.get(color) || 0;
      if (used < bestUse) {
        bestUse = used;
        best = color;
      }
    }
    wordColors.set(key, best);
    colorUse.set(best, bestUse + 1);
    return best;
  }

  function viewScale() {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 800;
    return clamp(0.85, Math.min(w / 1500, h / 880), 1.3);
  }

  /** 1회: 1.2~1.4rem 정도 ~ 여러 번: 3.5~4.5rem 이상 (화면 크기에 따라 함께 커집니다) */
  function fontSizeFor(count, maxCount, keyword, density) {
    const MIN_PX = 18;
    const MAX_PX = 88;
    const scale = viewScale();
    const t = maxCount > 1 ? clamp(0, (count - 1) / (maxCount - 1), 1) : 0;
    // 모든 단어가 1회뿐일 때는 너무 작아 보이지 않도록 중간 크기로 보여 줍니다.
    const eased = maxCount > 1 ? Math.pow(t, 0.62) : 0.42;

    // 작은 단어는 읽을 수 있는 크기로 유지하고, 큰 단어만 단어 수에 따라 조금 줄입니다.
    const basePx = MIN_PX * scale;
    const growPx = (MAX_PX - MIN_PX) * scale * density;
    let px = basePx + growPx * eased;

    const len = Array.from(keyword).length;
    if (len > 6) px *= clamp(0.3, 9.5 / len, 1);
    return Math.round(px);
  }

  function tipText(node) {
    return `‘${node.keyword}’ · ${node.count}회 언급`;
  }

  function showTip(el, node) {
    const tip = $('wcTip');
    tip.textContent = tipText(node);
    tip.hidden = false;
    const rect = el.getBoundingClientRect();
    tip.style.left = `${Math.round(clamp(16, rect.left + rect.width / 2, window.innerWidth - 16))}px`;
    tip.style.top = `${Math.round(Math.max(16, rect.top - 10))}px`;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(hideTip, 2800);
  }

  function hideTip() {
    clearTimeout(tipTimer);
    $('wcTip').hidden = true;
  }

  function pulseWord(node) {
    const el = node.el;
    el.classList.remove('is-pulsing');
    void el.offsetWidth;
    el.classList.add('is-pulsing');
    setTimeout(() => el.classList.remove('is-pulsing'), 520);
  }

  function createWordNode(item) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'cloud-word';
    el.dataset.keyword = item.keyword;

    const textEl = document.createElement('span');
    textEl.className = 'cw-text';
    textEl.textContent = item.keyword;

    const badgeEl = document.createElement('span');
    badgeEl.className = 'cw-badge';
    badgeEl.setAttribute('aria-hidden', 'true');

    el.append(textEl, badgeEl);

    const node = { el, textEl, badgeEl, count: null, keyword: item.keyword };

    el.addEventListener('pointerenter', () => showTip(el, node));
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('focus', () => showTip(el, node));
    el.addEventListener('blur', hideTip);
    el.addEventListener('click', () => showTip(el, node));

    return node;
  }

  function applyWord(node, item, maxCount, density) {
    const px = fontSizeFor(item.count, maxCount, item.keyword, density);
    const color = colorFor(item.keyword);
    node.el.style.fontSize = `${px}px`;
    node.el.style.color = color;
    node.el.dataset.count = String(item.count);
    node.el.title = tipText({ keyword: item.keyword, count: item.count });
    node.el.setAttribute('aria-label', `${item.keyword}, ${item.count}회 언급`);

    node.badgeEl.textContent = item.count >= 2 ? `×${item.count}` : '';
    node.badgeEl.hidden = item.count < 2;
  }

  function clearCloud() {
    cloudNodes.clear();
    const box = $('cloud');
    if (box) box.textContent = '';
    hideTip();
  }

  function renderCloud({ rebuild = false } = {}) {
    const q = currentQuestion();
    const box = $('cloud');
    if (!q || !box) return;

    if (rebuild) clearCloud();

    const list = keywordsFor(q.id);
    if (!list.length) {
      clearCloud();
      return;
    }

    const maxCount = list.reduce((max, item) => Math.max(max, item.count), 1);
    const density = list.length > 16 ? Math.max(0.5, Math.sqrt(16 / list.length)) : 1;
    const alive = new Set();

    list.forEach((item) => {
      const key = item.keyword.toLowerCase();
      alive.add(key);

      let node = cloudNodes.get(key);
      if (!node) {
        node = createWordNode(item);
        cloudNodes.set(key, node);
        box.appendChild(node.el);
        node.el.classList.add('is-new');
        setTimeout(() => node.el.classList.remove('is-new'), 460);
      }

      const previous = node.count;
      node.count = item.count;
      node.keyword = item.keyword;
      applyWord(node, item, maxCount, density);
      if (previous !== null && item.count > previous) pulseWord(node);
    });

    for (const [key, node] of [...cloudNodes.entries()]) {
      if (alive.has(key)) continue;
      cloudNodes.delete(key);
      node.el.classList.add('is-leaving');
      setTimeout(() => node.el.remove(), 320);
    }
  }

  /* ----------------------------------------------------------- render */

  function renderHead() {
    const q = currentQuestion();
    if (!q) return;
    $('qnum').textContent = `Q${q.index + 1}`;
    $('qlabel').textContent = q.label || '';
    $('questionText').textContent = q.title;
    $('questionHint').textContent = q.hint || '';
    $('qCount').textContent = String(state.counts[q.id] || 0);
    $('totalBadge').textContent = String(state.total || 0);

    const slide = $('slide');
    slide.classList.remove('enter');
    void slide.offsetWidth;
    slide.classList.add('enter');
  }

  function renderToggle() {
    [...$('viewToggle').querySelectorAll('.vt-btn')].forEach((btn) => {
      const active = btn.dataset.view === state.view;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function buildCard(response) {
    const q = currentQuestion();
    const card = document.createElement('article');
    card.className = 'card';
    card.dataset.id = response.id;
    if (response.id === lastNewId) card.classList.add('is-new');

    if (q && q.keywordsOnly) {
      card.classList.add('keyword-card');
      const tags = document.createElement('div');
      tags.className = 'kw-tags';
      const words = splitKeywords(response.text);
      const known = new Map(
        (state.keywordsByQuestion[q.id] || []).map((k) => [k.keyword.toLowerCase(), k.count])
      );
      (words.length ? words : [response.text]).forEach((word) => {
        const tag = document.createElement('span');
        tag.className = 'kw-tag';
        const n = known.get(word.toLowerCase()) || 0;
        tag.textContent = n >= 2 ? `${word} ×${n}` : word;
        tags.appendChild(tag);
      });
      card.appendChild(tags);
    } else {
      const text = document.createElement('p');
      text.className = 'card-text';
      text.style.margin = '0';
      text.textContent = response.text;
      card.appendChild(text);
    }

    const time = document.createElement('div');
    time.className = 'card-time';
    time.textContent = timeLabel(response.createdAt);
    card.appendChild(time);

    const del = document.createElement('button');
    del.className = 'card-del';
    del.type = 'button';
    del.title = '이 답변 삭제';
    del.setAttribute('aria-label', '이 답변 삭제');
    del.textContent = '×';
    del.addEventListener('click', () => removeResponse(response));
    card.appendChild(del);

    return card;
  }

  function renderCards() {
    const list = responsesForCurrent();
    const container = $('cards');
    container.textContent = '';
    list.forEach((response) => container.appendChild(buildCard(response)));
  }

  function renderEmpty(count) {
    const noResponse = count === 0;
    $('emptyTitle').textContent = noResponse ? '아직 응답이 없어요' : '단어를 모으는 중이에요';
    $('emptyDesc').textContent = noResponse
      ? '참여자에게 링크를 알려 주세요. 답변이 오면 이 화면에 바로 나타납니다.'
      : '짧은 단어로 답하면 워드클라우드에 나타납니다. 카드 목록에서 원문을 볼 수 있어요.';
    $('emptyQrBox').hidden = !noResponse;
    $('emptyUrl').hidden = !noResponse;
  }

  function updateSectionVisibility() {
    const q = currentQuestion();
    const words = q ? keywordsFor(q.id) : [];
    const cards = responsesForCurrent();
    const count = q ? state.counts[q.id] || 0 : 0;
    const isCloud = state.view === VIEW_CLOUD;

    $('cloudWrap').hidden = !isCloud;
    $('cloudCaption').hidden = !isCloud || words.length === 0;
    $('cards').hidden = isCloud || cards.length === 0;

    const showEmpty = isCloud ? words.length === 0 : cards.length === 0;
    $('empty').hidden = !showEmpty;
    if (showEmpty) renderEmpty(count);
  }

  function renderDots() {
    const dots = $('dots');
    dots.textContent = '';
    state.questions.forEach((q) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dot' + (q.index === state.current ? ' active' : '');
      btn.setAttribute('aria-label', `Q${q.index + 1} ${q.label}`);
      const label = document.createElement('span');
      label.textContent = `Q${q.index + 1}`;
      const n = document.createElement('span');
      n.className = 'dot-n';
      n.textContent = String(state.counts[q.id] || 0);
      btn.append(label, n);
      btn.addEventListener('click', () => goTo(q.index));
      dots.appendChild(btn);
    });

    $('btnPrev').disabled = state.current <= 0;
    $('btnNext').disabled = state.current >= state.questions.length - 1;
  }

  function renderAll() {
    renderHead();
    renderToggle();
    renderCloud({ rebuild: true });
    renderCards();
    updateSectionVisibility();
    renderDots();
  }

  function refreshCounts(counts, total) {
    if (counts) state.counts = counts;
    if (typeof total === 'number') state.total = total;
    const q = currentQuestion();
    if (q) $('qCount').textContent = String(state.counts[q.id] || 0);
    $('totalBadge').textContent = String(state.total || 0);
    renderDots();
  }

  /* ---------------------------------------------------------- actions */

  function setView(view) {
    const next = view === VIEW_CARDS ? VIEW_CARDS : VIEW_CLOUD;
    if (next === state.view) return;
    state.view = next;
    renderToggle();
    if (state.view === VIEW_CARDS) {
      renderCards();
    } else {
      renderCloud({ rebuild: true });
    }
    updateSectionVisibility();
    hideTip();
  }

  async function refreshAll() {
    try {
      const data = await api('/api/state');
      state.questions = data.questions;
      state.current = data.currentQuestion;
      state.counts = data.counts;
      state.total = data.total;
      state.responses = data.responses;
      state.keywordsByQuestion = data.keywordsByQuestion || {};
      lastNewId = null;
      renderAll();
      toast('최신 상태로 새로고침했어요');
    } catch (err) {
      toast('새로고침하지 못했어요. 연결을 확인해 주세요.');
    }
  }

  async function goTo(index) {
    if (index < 0 || index >= state.questions.length || index === state.current) return;
    state.current = index;
    lastNewId = null;
    renderAll();
    try {
      await api('/api/question', { method: 'POST', body: JSON.stringify({ index }) });
    } catch (err) {
      toast(err.message);
    }
  }

  async function removeResponse(response) {
    const preview = response.text.length > 40 ? `${response.text.slice(0, 40)}…` : response.text;
    if (!window.confirm(`이 답변을 삭제할까요?\n\n“${preview}”`)) return;
    try {
      const result = await api(`/api/responses/${encodeURIComponent(response.id)}`, { method: 'DELETE' });
      state.responses = state.responses.filter((r) => r.id !== response.id);
      applyKeywords(result);
      refreshCounts(result.counts, result.total);
      const card = document.querySelector(`.card[data-id="${CSS.escape(response.id)}"]`);
      card?.remove();
      renderCloud();
      updateSectionVisibility();
      toast('답변을 삭제했어요');
    } catch (err) {
      toast(err.message);
    }
  }

  async function resetAll() {
    const n = state.total || 0;
    if (n === 0) {
      toast('지울 응답이 없어요');
      return;
    }
    const ok = window.confirm(
      `응답 ${n}개를 모두 지웁니다.\n초기화 전 데이터는 서버의 data/backups/ 폴더에 자동 백업됩니다.\n\n계속할까요?`
    );
    if (!ok) return;
    try {
      const result = await api('/api/reset', { method: 'POST' });
      state.responses = [];
      state.keywordsByQuestion = {};
      state.counts = result.counts || {};
      state.total = 0;
      lastNewId = null;
      refreshCounts(state.counts, 0);
      renderAll();
      toast('모든 응답을 초기화했어요');
    } catch (err) {
      toast(err.message);
    }
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {
        toast('이 브라우저에서는 전체화면을 쓸 수 없어요');
      });
    } else {
      document.exitFullscreen?.();
    }
  }

  async function loadQr() {
    try {
      const data = await api('/api/qr?size=640');
      $('qrImg').src = data.dataUrl;
      $('qrBig').src = data.dataUrl;
      const pretty = data.url.replace(/^https?:\/\//, '');
      $('joinUrl').textContent = pretty;
      $('joinUrl').href = data.url;
      $('qrUrl').textContent = data.url;
      $('emptyUrl').textContent = pretty;
      $('emptyQr').src = data.dataUrl;
    } catch (err) {
      console.warn('QR 생성 실패', err);
    }
  }

  function setConn(status) {
    const box = $('conn');
    box.dataset.state = status;
    box.querySelector('.conn-text').textContent =
      status === 'live' ? '실시간 연결됨' : status === 'down' ? '재연결 중…' : '연결 중';
  }

  /* ------------------------------------------------------------- SSE */

  function scheduleNewHighlight() {
    clearTimeout(newIdTimer);
    newIdTimer = setTimeout(() => {
      document.querySelector(`.card[data-id="${CSS.escape(lastNewId)}"]`)?.classList.remove('is-new');
    }, 2600);
  }

  function handleEvent(payload) {
    if (!payload || !payload.type) return;

    switch (payload.type) {
      case 'hello':
        setConn('live');
        break;
      case 'response': {
        const response = payload.response;
        const isNew = response && !state.responses.some((r) => r.id === response.id);
        if (isNew) {
          state.responses.push(response);
          lastNewId = response.id;
          scheduleNewHighlight();
        }
        applyKeywords(payload);
        refreshCounts(payload.counts, payload.total);

        const q = currentQuestion();
        const sameQuestion = response && q && response.questionId === q.id;
        if (sameQuestion) {
          if (state.view === VIEW_CLOUD) {
            renderCloud();
          } else if (isNew && !document.querySelector(`.card[data-id="${CSS.escape(response.id)}"]`)) {
            $('cards').prepend(buildCard(response));
          }
          updateSectionVisibility();
        } else if (response) {
          const other = state.questions.find((x) => x.id === response.questionId);
          toast(`${other ? `Q${other.index + 1}에 ` : ''}새 답변이 도착했어요`);
        }
        break;
      }
      case 'delete': {
        state.responses = state.responses.filter((r) => r.id !== payload.id);
        document.querySelector(`.card[data-id="${CSS.escape(payload.id)}"]`)?.remove();
        applyKeywords(payload);
        refreshCounts(payload.counts, payload.total);
        renderCloud();
        updateSectionVisibility();
        break;
      }
      case 'reset':
        state.responses = [];
        state.keywordsByQuestion = {};
        lastNewId = null;
        refreshCounts(payload.counts || {}, 0);
        renderAll();
        break;
      case 'question':
        state.current = payload.currentQuestion;
        lastNewId = null;
        applyKeywords(payload);
        refreshCounts(payload.counts, payload.total);
        renderAll();
        break;
      default:
        break;
    }
  }

  function connect() {
    if (!('EventSource' in window)) {
      startPolling();
      return;
    }
    if (source) source.close();
    setConn('connecting');
    source = new EventSource('/api/stream');

    source.onopen = () => {
      setConn('live');
      stopPolling();
    };
    source.onmessage = (event) => {
      try {
        handleEvent(JSON.parse(event.data));
      } catch (err) {
        console.warn('이벤트 처리 실패', err);
      }
    };
    source.onerror = () => {
      setConn('down');
      startPolling();
    };
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      try {
        const data = await api('/api/state');
        const signature = JSON.stringify([
          data.currentQuestion,
          data.total,
          data.keywordsByQuestion || data.keywords
        ]);
        if (signature === lastSignature) return;
        lastSignature = signature;

        const questionChanged = data.currentQuestion !== state.current;
        state.questions = data.questions;
        state.current = data.currentQuestion;
        state.counts = data.counts;
        state.total = data.total;
        state.responses = data.responses;
        state.keywordsByQuestion = data.keywordsByQuestion || {};

        if (questionChanged) {
          lastNewId = null;
          renderAll();
        } else {
          renderHead();
          renderCloud();
          renderCards();
          updateSectionVisibility();
        }
      } catch (err) {
        /* 조용히 재시도 */
      }
    }, 4000);
  }

  function stopPolling() {
    if (!pollTimer) return;
    clearInterval(pollTimer);
    pollTimer = null;
  }

  /* ------------------------------------------------------------ init */

  async function boot() {
    try {
      const data = await api('/api/state');
      state.questions = data.questions;
      state.current = data.currentQuestion;
      state.counts = data.counts;
      state.total = data.total;
      state.responses = data.responses;
      state.keywordsByQuestion = data.keywordsByQuestion || {};
      lastSignature = JSON.stringify([
        data.currentQuestion,
        data.total,
        data.keywordsByQuestion || data.keywords
      ]);
      renderAll();
    } catch (err) {
      toast('서버에 연결하지 못했어요. 새로고침해 주세요.');
    }

    loadQr();
    connect();

    $('btnPrev').addEventListener('click', () => goTo(state.current - 1));
    $('btnNext').addEventListener('click', () => goTo(state.current + 1));
    $('btnRefresh').addEventListener('click', refreshAll);
    $('btnFullscreen').addEventListener('click', toggleFullscreen);
    $('btnReset').addEventListener('click', resetAll);

    $('viewToggle').addEventListener('click', (event) => {
      const btn = event.target.closest('.vt-btn');
      if (btn) setView(btn.dataset.view);
    });

    $('qrButton').addEventListener('click', () => {
      $('qrOverlay').hidden = false;
    });
    $('qrClose').addEventListener('click', () => {
      $('qrOverlay').hidden = true;
    });
    $('qrOverlay').addEventListener('click', (event) => {
      if (event.target === $('qrOverlay')) $('qrOverlay').hidden = true;
    });

    document.addEventListener('keydown', (event) => {
      if (event.target && /input|textarea/i.test(event.target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        goTo(state.current + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goTo(state.current - 1);
      } else if (event.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (event.key.toLowerCase() === 'v') {
        setView(state.view === VIEW_CLOUD ? VIEW_CARDS : VIEW_CLOUD);
      } else if (event.key === 'Escape') {
        $('qrOverlay').hidden = true;
        hideTip();
      }
    });

    document.addEventListener('fullscreenchange', () => {
      $('btnFullscreen').textContent = document.fullscreenElement ? '전체화면 종료' : '전체화면';
      renderCloud();
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => renderCloud(), 180);
    });

    window.addEventListener('scroll', hideTip, true);

    window.addEventListener('beforeunload', () => {
      source?.close();
      stopPolling();
    });
  }

  boot();
})();
