'use strict';

/* 발표자 슬라이드 화면 */
(function () {
  const $ = (id) => document.getElementById(id);

  const state = {
    questions: [],
    current: 0,
    counts: {},
    total: 0,
    responses: [],
    keywords: []
  };

  let source = null;
  let pollTimer = null;
  let newIdTimer = null;
  let lastNewId = null;

  /* ------------------------------------------------------------ utils */

  const splitKeywords = (text) =>
    String(text || '')
      .split(/[,，、·・\/|;:\n\r\t#]+/)
      .map((s) => s.replace(/[.!?~…"'`]+$/u, '').trim())
      .filter(Boolean);

  /** 1번 문항 키워드 빈도(서버와 같은 규칙: 쉼표·가운뎃점 기준, 한 사람 중복은 1회) */
  function computeKeywords() {
    const counts = new Map();
    state.responses
      .filter((r) => r.questionId === 'q1')
      .forEach((r) => {
        const seen = new Set();
        splitKeywords(r.text).forEach((word) => {
          const key = word.toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);
          counts.set(word, (counts.get(word) || 0) + 1);
        });
      });
    return [...counts.entries()]
      .map(([keyword, count]) => ({ keyword, count }))
      .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'ko'))
      .slice(0, 12);
  }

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

  /* ----------------------------------------------------------- render */

  
  function currentQuestion() {
    return state.questions[state.current] || state.questions[0] || null;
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

  function renderKeywordRow() {
    const q = currentQuestion();
    const row = $('kwRow');
    if (!q || !q.keywordsOnly) {
      row.hidden = true;
      row.textContent = '';
      return;
    }

    const list = state.keywords || [];
    row.hidden = false;
    row.textContent = '';

    if (!list.length) {
      const hint = document.createElement('span');
      hint.className = 'qhint';
      hint.textContent = '키워드가 모이면 여기에 많이 나온 순서로 표시됩니다.';
      row.appendChild(hint);
      return;
    }

    const max = list[0].count || 1;
    list.forEach((item, index) => {
      const chip = document.createElement('span');
      chip.className = 'kw-chip';
      const size = 0.85 + (item.count / max) * 0.65 - index * 0.015;
      chip.style.fontSize = `${Math.max(0.8, size).toFixed(2)}rem`;
      const name = document.createElement('span');
      name.textContent = item.keyword;
      const count = document.createElement('span');
      count.className = 'kw-n';
      count.textContent = String(item.count);
      chip.append(name, count);
      row.appendChild(chip);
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
      const known = new Map((state.keywords || []).map((k) => [k.keyword.toLowerCase(), k.count]));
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

    const empty = $('empty');
    empty.hidden = list.length > 0;
    container.hidden = list.length === 0;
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
    state.keywords = computeKeywords();
    renderHead();
    renderKeywordRow();
    renderCards();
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

  async function refreshAll() {
    try {
      const data = await api('/api/state');
      state.questions = data.questions;
      state.current = data.currentQuestion;
      state.counts = data.counts;
      state.total = data.total;
      state.responses = data.responses;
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
      await api(`/api/responses/${encodeURIComponent(response.id)}`, { method: 'DELETE' });
      state.responses = state.responses.filter((r) => r.id !== response.id);
      renderAll();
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
      await api('/api/reset', { method: 'POST' });
      state.responses = [];
      renderAll();
      refreshCounts(null, 0);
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
    $('conn').querySelector('.conn-text').textContent =
      status === 'live' ? '실시간 연결됨' : status === 'down' ? '재연결 중…' : '연결 중';
  }

  /* ------------------------------------------------------------- SSE */

  function handleEvent(payload) {
    if (!payload || !payload.type) return;

    switch (payload.type) {
      case 'hello':
        setConn('live');
        break;
      case 'response': {
        if (payload.response && !state.responses.some((r) => r.id === payload.response.id)) {
          state.responses.push(payload.response);
          lastNewId = payload.response.id;
          clearTimeout(newIdTimer);
          newIdTimer = setTimeout(() => {
            const card = document.querySelector(`.card[data-id="${CSS.escape(lastNewId)}"]`);
            card?.classList.remove('is-new');
          }, 2600);
        }
        refreshCounts(payload.counts, payload.total);
        if (payload.response && currentQuestion() && payload.response.questionId === currentQuestion().id) {
          if (!document.querySelector(`.card[data-id="${payload.response.id}"]`)) {
            $('cards').prepend(buildCard(payload.response));
            $('cards').hidden = false;
            $('empty').hidden = true;
          }
          renderKeywordRowIfNeeded();
        } else if (payload.response) {
          const q = state.questions.find((x) => x.id === payload.response.questionId);
          toast(`${q ? `Q${q.index + 1}에 ` : ''}새 답변이 도착했어요`);
        }
        break;
      }
      case 'delete': {
        state.responses = state.responses.filter((r) => r.id !== payload.id);
        const card = document.querySelector(`.card[data-id="${payload.id}"]`);
        card?.remove();
        refreshCounts(payload.counts, payload.total);
        const list = responsesForCurrent();
        $('cards').hidden = list.length === 0;
        $('empty').hidden = list.length > 0;
        renderKeywordRowIfNeeded();
        break;
      }
      case 'reset':
        state.responses = [];
        lastNewId = null;
        refreshCounts(payload.counts || {}, 0);
        renderKeywordRowIfNeeded();
        renderCards();
        break;
      case 'question':
        state.current = payload.currentQuestion;
        lastNewId = null;
        refreshCounts(payload.counts, payload.total);
        renderAll();
        break;
      default:
        break;
    }
  }

  function renderKeywordRowIfNeeded() {
    // 1번 문항 키워드 칩은 응답 변화에 따라 다시 계산합니다.
    const q = currentQuestion();
    if (!q || !q.keywordsOnly) return;
    state.keywords = computeKeywords();
    renderKeywordRow();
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
        const local = JSON.stringify({ current: state.current, total: state.total });
        state.responses = data.responses;
        state.counts = data.counts;
        state.total = data.total;
        state.keywords = data.keywords || [];
        const changed = local !== JSON.stringify({ current: data.currentQuestion, total: data.total });
        state.current = data.currentQuestion;
        if (changed) renderAll();
        else {
          renderCards();
          renderKeywordRow();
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
      state.keywords = data.keywords || [];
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
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        goTo(state.current + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goTo(state.current - 1);
      } else if (event.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (event.key === 'Escape') {
        $('qrOverlay').hidden = true;
      }
    });

    document.addEventListener('fullscreenchange', () => {
      $('btnFullscreen').textContent = document.fullscreenElement ? '전체화면 종료' : '전체화면';
    });

    window.addEventListener('beforeunload', () => {
      source?.close();
      stopPolling();
    });
  }

  boot();
})();
