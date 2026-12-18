'use strict';

/* 참여자 모바일 화면 */
(function () {
  const $ = (id) => document.getElementById(id);

  const state = {
    questions: [],
    current: 0,
    counts: {},
    total: 0
  };

  let source = null;
  let submitting = false;
  let answeredQuestionId = null;

  const codePoints = (text) => Array.from(String(text || '')).length;

  function currentQuestion() {
    return state.questions[state.current] || state.questions[0] || null;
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
    }, 2600);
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

  /* ------------------------------------------------------------ render */

  function renderSteps() {
    const box = $('steps');
    box.textContent = '';
    state.questions.forEach((q, i) => {
      const bar = document.createElement('span');
      bar.className = 'step' + (i === state.current ? ' active' : i < state.current ? ' done' : '');
      bar.title = `Q${i + 1} ${q.label}`;
      box.appendChild(bar);
    });
  }

  function renderQuestion() {
    const q = currentQuestion();
    if (!q) return;
    $('qnum').textContent = `Q${q.index + 1}`;
    $('qlabel').textContent = q.label || '';
    $('questionText').textContent = q.title;
    $('questionHint').textContent = q.hint || '';
    $('maxLen').textContent = String(q.maxLength || 100);
    $('answerInput').placeholder = q.placeholder || '여기에 적어 주세요';
    renderSteps();
    renderSocial();
    updateCounter();

    document.title = `Q${q.index + 1} · 새이룸 청년부 연말 Q&A`;
  }

  function renderSocial() {
    const q = currentQuestion();
    if (!q) return;
    const n = state.counts[q.id] || 0;
    const el = $('social');
    el.textContent = '';
    if (n === 0) {
      el.textContent = '첫 번째 답변을 남겨 주세요';
    } else {
      el.append('지금까지 ');
      const strong = document.createElement('strong');
      strong.textContent = String(n);
      el.append(strong, '개의 답변이 모였어요');
    }
  }

  function updateCounter() {
    const q = currentQuestion();
    const max = (q && q.maxLength) || 100;
    const input = $('answerInput');
    const len = codePoints(input.value);
    const counter = $('counter');
    counter.textContent = String(len);
    const wrap = counter.parentElement;
    wrap.classList.toggle('near', len >= max - 10 && len < max);
    wrap.classList.toggle('full', len >= max);
    $('submitBtn').disabled = submitting || input.value.trim().length === 0;
  }

  function showForm() {
    $('doneView').hidden = true;
    $('formView').hidden = false;
    $('answerInput').value = '';
    updateCounter();
    setTimeout(() => {
      // 모바일 키보드 자동 팝업은 방해가 되어 포커스는 주지 않습니다.
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 10);
  }

  function showDone(answer, question) {
    $('formView').hidden = true;
    $('doneView').hidden = false;
    $('doneAnswer').textContent = answer;
    $('doneNext').hidden = true;
    answeredQuestionId = question.id;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ----------------------------------------------------------- actions */

  async function submit(event) {
    event.preventDefault();
    if (submitting) return;

    const q = currentQuestion();
    if (!q) return;

    const input = $('answerInput');
    // 줄바꿈은 키워드 구분자로 쓰이므로 살리고, 공백·탭만 정리합니다.
    const text = input.value
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t\f\v\u00A0]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
    if (!text) {
      toast('답변을 먼저 적어 주세요');
      return;
    }

    submitting = true;
    const btn = $('submitBtn');
    btn.classList.add('sending');
    btn.disabled = true;
    btn.textContent = '보내는 중…';

    try {
      const result = await api('/api/responses', {
        method: 'POST',
        body: JSON.stringify({ questionId: q.id, text })
      });
      // 서버가 돌려준 집계를 그대로 사용합니다(SSE와 중복 집계 방지).
      if (result.counts) state.counts = result.counts;
      if (typeof result.total === 'number') state.total = result.total;
      showDone(text, q);
      if (navigator.vibrate) navigator.vibrate(18);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    } finally {
      submitting = false;
      btn.classList.remove('sending');
      btn.textContent = '답변 보내기';
      updateCounter();
    }
  }

  /* --------------------------------------------------------------- SSE */

  function handleEvent(payload) {
    if (!payload || !payload.type) return;

    if (payload.type === 'hello') {
      setLive('live');
      return;
    }

    if (payload.type === 'question') {
      const changed = payload.currentQuestion !== state.current;
      state.current = payload.currentQuestion;
      if (payload.counts) state.counts = payload.counts;
      if (typeof payload.total === 'number') state.total = payload.total;

      if (changed) {
        renderQuestion();
        if (!$('doneView').hidden) {
          showForm();
          toast('새 질문이 시작됐어요');
        } else {
          toast('발표자가 다음 질문으로 넘어갔어요');
        }
      }
      return;
    }

    if (payload.type === 'response') {
      if (payload.counts) state.counts = payload.counts;
      if (typeof payload.total === 'number') state.total = payload.total;
      renderSocial();
      if (payload.response && answeredQuestionId === payload.response.questionId) {
        // 이미 답한 문항에 다른 사람 답변이 쌓이면 완료 화면에서 살짝 알려 줍니다.
        const q = state.questions.find((x) => x.id === answeredQuestionId);
        if (q && !$('doneView').hidden) {
          $('doneNext').hidden = false;
          $('doneNext').textContent = `이 질문에 ${state.counts[q.id] || 0}개의 답변이 모였어요`;
        }
      }
      return;
    }

    if (payload.type === 'questions') {
      const before = currentQuestion();
      if (Array.isArray(payload.questions)) state.questions = payload.questions;
      if (payload.counts) state.counts = payload.counts;
      if (typeof payload.total === 'number') state.total = payload.total;
      if (!state.questions.length) return;

      let nextIndex = typeof payload.currentQuestion === 'number' ? payload.currentQuestion : state.current;
      nextIndex = Math.max(0, Math.min(nextIndex, state.questions.length - 1));
      state.current = nextIndex;

      if (answeredQuestionId && !state.questions.some((q) => q.id === answeredQuestionId)) {
        answeredQuestionId = null;
      }

      const after = currentQuestion();
      const changed = !before || !after || before.id !== after.id;
      renderQuestion();

      if (changed) {
        // 다른 문항으로 바뀌었거나 현재 문항이 삭제된 경우: 입력 화면으로 되돌립니다.
        showForm();
        toast('질문이 바뀌었어요');
      } else {
        // 같은 문항의 문구만 수정된 경우: 입력 중인 내용은 그대로 둡니다.
        toast('질문이 업데이트됐어요');
      }
      return;
    }

    if (payload.type === 'reset') {
      state.counts = payload.counts || {};
      state.total = 0;
      renderSocial();
      return;
    }

    if (payload.type === 'delete') {
      if (payload.counts) state.counts = payload.counts;
      renderSocial();
    }
  }

  function setLive(status) {
    const el = $('live');
    el.dataset.state = status;
    el.lastChild.textContent = status === 'live' ? '실시간' : status === 'down' ? '재연결 중' : '연결 중';
  }

  function connect() {
    if (!('EventSource' in window)) {
      setLive('down');
      return;
    }
    source = new EventSource('/api/stream');
    source.onopen = () => setLive('live');
    source.onmessage = (event) => {
      try {
        handleEvent(JSON.parse(event.data));
      } catch (err) {
        console.warn('이벤트 처리 실패', err);
      }
    };
    source.onerror = () => setLive('down');
  }

  /* -------------------------------------------------------------- init */

  async function boot() {
    try {
      const data = await api('/api/state');
      state.questions = data.questions;
      state.current = data.currentQuestion;
      state.counts = data.counts;
      state.total = data.total;
      renderQuestion();
    } catch (err) {
      toast('연결이 원활하지 않아요. 잠시 뒤 새로고침해 주세요.');
    }

    connect();

    $('answerForm').addEventListener('submit', submit);
    $('againBtn').addEventListener('click', showForm);

    const input = $('answerInput');
    input.addEventListener('input', () => {
      const q = currentQuestion();
      const max = (q && q.maxLength) || 100;
      if (codePoints(input.value) > max) {
        input.value = Array.from(input.value).slice(0, max).join('');
      }
      updateCounter();
    });

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (input.value.trim()) submit(event);
      }
    });

    // 입력 중 화면이 위로 튀지 않도록
    input.addEventListener('focus', () => {
      setTimeout(() => input.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250);
    });

    window.addEventListener('beforeunload', () => source?.close());
  }

  boot();
})();
