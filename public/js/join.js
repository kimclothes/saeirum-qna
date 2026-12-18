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

  /* 모바일 한글 IME 조합(composition) 상태.
     마지막 음절이 조합 중일 때 전송하면 그 글자가 빠진 채 읽힐 수 있어(예: '하나님' → '하나')
     조합이 확정(compositionend)된 뒤에 전송하고, 조합 중에는 input.value를 건드리지 않습니다. */
  const ime = {
    composing: false,
    data: '',
    pendingSubmit: false,
    timer: null
  };

  const codePoints = (text) => Array.from(String(text || '')).length;

  /** 조합 중인 글자(compositionupdate.data)가 value에 아직 반영되지 않은 브라우저(iOS Safari 등)를
   *  대비해 실제 입력값을 만듭니다. value에 이미 들어 있으면 그대로 돌려줍니다. */
  function composedValue(input) {
    const value = input.value;
    if (!ime.composing || !ime.data || value.endsWith(ime.data)) return value;
    const pos =
      typeof input.selectionEnd === 'number' && input.selectionEnd >= 0 && input.selectionEnd <= value.length
        ? input.selectionEnd
        : value.length;
    return value.slice(0, pos) + ime.data + value.slice(pos);
  }

  /** 조합 중이 아닐 때만 글자 수 제한을 적용합니다. (조합 중 value 재할당은 조합을 깨뜨립니다) */
  function clampInputValue() {
    if (ime.composing) return;
    const input = $('answerInput');
    const q = currentQuestion();
    const max = (q && q.maxLength) || 100;
    if (codePoints(input.value) > max) {
      input.value = Array.from(input.value).slice(0, max).join('');
    }
  }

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
    const value = composedValue(input);
    const len = codePoints(value);
    const counter = $('counter');
    counter.textContent = String(len);
    const wrap = counter.parentElement;
    wrap.classList.toggle('near', len >= max - 10 && len < max);
    wrap.classList.toggle('full', len >= max);
    $('submitBtn').disabled = submitting || value.trim().length === 0;
  }

  function showForm() {
    $('doneView').hidden = true;
    $('formView').hidden = false;
    ime.composing = false;
    ime.data = '';
    ime.pendingSubmit = false;
    clearTimeout(ime.timer);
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

  /** 현재 입력값을 전송용 텍스트로 정리합니다. (조합 중인 마지막 글자 포함) */
  function readAnswerText() {
    const input = $('answerInput');
    // 줄바꿈은 키워드 구분자로 쓰이므로 살리고, 공백·탭만 정리합니다.
    return composedValue(input)
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t\f\v\u00A0]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  async function sendAnswer() {
    if (submitting) return;

    const q = currentQuestion();
    if (!q) return;

    const text = readAnswerText();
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

  function submit(event) {
    event.preventDefault();
    if (submitting) return;

    const input = $('answerInput');
    if (ime.composing || input.isComposing) {
      // 조합 중 전송(버튼 터치 등): 조합이 확정된 뒤로 미룹니다.
      ime.pendingSubmit = true;
      clearTimeout(ime.timer);
      ime.timer = setTimeout(() => {
        // compositionend가 오지 않는 환경을 위한 안전장치: 조합 중인 글자를 합쳐 전송합니다.
        if (!ime.pendingSubmit) return;
        ime.pendingSubmit = false;
        if (submitting) return;
        if (ime.composing) {
          // 아직 조합 중이면 조합 중인 글자를 합쳐서(composedValue) 전송합니다.
          sendAnswer();
          ime.composing = false;
          ime.data = '';
        } else {
          sendAnswer();
        }
      }, 200);
      // 일부 모바일 브라우저는 입력창에서 포커스가 빠질 때 조합을 확정합니다.
      if (document.activeElement === input && typeof input.blur === 'function') input.blur();
      return;
    }

    sendAnswer();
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
    input.addEventListener('compositionstart', () => {
      ime.composing = true;
      ime.data = '';
    });
    input.addEventListener('compositionupdate', (event) => {
      ime.data = event.data || '';
      updateCounter();
    });
    input.addEventListener('compositionend', () => {
      ime.composing = false;
      ime.data = '';
      // 조합이 끝난 뒤에야 글자 수 제한을 적용합니다.
      clampInputValue();
      updateCounter();
      if (ime.pendingSubmit) {
        ime.pendingSubmit = false;
        clearTimeout(ime.timer);
        // Safari 등은 compositionend 직후 value가 확정되는 경우가 있어 한 박자 뒤에 읽습니다.
        setTimeout(() => {
          if (!ime.composing && !submitting) sendAnswer();
        }, 0);
      }
    });

    input.addEventListener('input', () => {
      // 조합 중에는 value를 다시 쓰지 않습니다(조합 취소·마지막 글자 유실 방지).
      if (!ime.composing && !input.isComposing) clampInputValue();
      updateCounter();
    });

    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey) return;
      // 조합 중 Enter(모바일에서 keyCode 229 포함)는 조합 확정용이므로 전송하지 않습니다.
      if (event.isComposing || event.keyCode === 229 || ime.composing) return;
      event.preventDefault();
      if (composedValue(input).trim()) submit(event);
    });

    // 입력 중 화면이 위로 튀지 않도록
    input.addEventListener('focus', () => {
      setTimeout(() => input.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250);
    });

    window.addEventListener('beforeunload', () => source?.close());
  }

  boot();
})();
