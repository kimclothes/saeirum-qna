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

  /* 발표자 전용 문항 편집 상태 */
  const editState = { draft: [], saving: false };
  const EDIT_LIMITS = { label: 20, title: 120, short: 40, hint: 240, placeholder: 80, maxQuestions: 12 };
  const EDIT_FIELDS = ['label', 'title', 'short', 'hint', 'placeholder', 'maxLength', 'keywordsOnly'];

  /* --------------------------------------------------- 문항 편집 (발표자 전용) */

  function blankQuestion() {
    return {
      id: null,
      label: '',
      title: '',
      short: '',
      hint: '',
      placeholder: '',
      maxLength: 100,
      keywordsOnly: false
    };
  }

  function draftFromState() {
    return state.questions.map((q) => ({
      id: q.id || null,
      label: q.label || '',
      title: q.title || '',
      short: q.short || '',
      hint: q.hint || '',
      placeholder: q.placeholder || '',
      maxLength: q.maxLength || 100,
      keywordsOnly: !!q.keywordsOnly
    }));
  }

  function editorField(caption, input, extraClass) {
    const wrap = document.createElement('label');
    wrap.className = 'qe-field' + (extraClass ? ` ${extraClass}` : '');
    const cap = document.createElement('span');
    cap.className = 'qe-field-label';
    cap.textContent = caption;
    wrap.append(cap, input);
    return wrap;
  }

  function makeEditorInput(q, key, attrs) {
    const input = document.createElement('input');
    input.type = attrs.type || 'text';
    input.className = 'qe-input' + (attrs.className ? ` ${attrs.className}` : '');
    input.value = q[key] == null ? '' : String(q[key]);
    if (attrs.maxLength) input.maxLength = attrs.maxLength;
    if (attrs.min !== undefined) input.min = String(attrs.min);
    if (attrs.max !== undefined) input.max = String(attrs.max);
    if (attrs.placeholder) input.placeholder = attrs.placeholder;
    if (attrs.ariaLabel) input.setAttribute('aria-label', attrs.ariaLabel);
    input.addEventListener('input', () => {
      q[key] = key === 'maxLength' ? input.value : input.value;
    });
    return input;
  }

  function renderEditor() {
    const list = $('qeList');
    list.textContent = '';

    editState.draft.forEach((q, i) => {
      const card = document.createElement('section');
      card.className = 'qe-card';
      card.dataset.index = String(i);

      const head = document.createElement('div');
      head.className = 'qe-card-head';
      const badge = document.createElement('span');
      badge.className = 'qe-qnum';
      badge.textContent = `Q${i + 1}`;
      const idTag = document.createElement('span');
      idTag.className = 'qe-id';
      idTag.textContent = q.id ? `ID ${q.id}` : '새 문항';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'qe-del';
      del.textContent = '삭제';
      del.disabled = editState.draft.length <= 1;
      del.setAttribute('aria-label', `${i + 1}번 문항 삭제`);
      del.addEventListener('click', () => {
        if (editState.draft.length <= 1) return;
        editState.draft.splice(i, 1);
        renderEditor();
      });
      head.append(badge, idTag, del);

      const grid = document.createElement('div');
      grid.className = 'qe-grid';

      const titleInput = makeEditorInput(q, 'title', {
        maxLength: EDIT_LIMITS.title,
        className: 'qe-input-title',
        placeholder: '참여자에게 보여 줄 질문 문구',
        ariaLabel: `${i + 1}번 문항 질문 문구`
      });
      grid.appendChild(editorField('질문 문구 *', titleInput));

      const row = document.createElement('div');
      row.className = 'qe-row';
      row.append(
        editorField(
          '짧은 이름 (배지)',
          makeEditorInput(q, 'label', {
            maxLength: EDIT_LIMITS.label,
            placeholder: '예: 키워드, 기억, 소망',
            ariaLabel: `${i + 1}번 문항 짧은 이름`
          })
        ),
        editorField(
          '짧은 제목',
          makeEditorInput(q, 'short', {
            maxLength: EDIT_LIMITS.short,
            placeholder: '비워 두면 질문 문구를 줄여 사용',
            ariaLabel: `${i + 1}번 문항 짧은 제목`
          })
        )
      );
      grid.appendChild(row);

      grid.appendChild(
        editorField(
          '안내 문구',
          makeEditorInput(q, 'hint', {
            maxLength: EDIT_LIMITS.hint,
            placeholder: '참여자 화면 질문 아래 안내 문구',
            ariaLabel: `${i + 1}번 문항 안내 문구`
          })
        )
      );

      grid.appendChild(
        editorField(
          '입력창 예시 (placeholder)',
          makeEditorInput(q, 'placeholder', {
            maxLength: EDIT_LIMITS.placeholder,
            placeholder: '예: 감사, 겨울 수련회, 기도',
            ariaLabel: `${i + 1}번 문항 입력 예시`
          })
        )
      );

      const row2 = document.createElement('div');
      row2.className = 'qe-row';
      const maxInput = makeEditorInput(q, 'maxLength', {
        type: 'number',
        min: 10,
        max: 200,
        className: 'qe-input-num',
        ariaLabel: `${i + 1}번 문항 글자 수 제한`
      });
      const kwWrap = document.createElement('label');
      kwWrap.className = 'qe-check';
      const kw = document.createElement('input');
      kw.type = 'checkbox';
      kw.checked = !!q.keywordsOnly;
      kw.addEventListener('change', () => {
        q.keywordsOnly = kw.checked;
      });
      const kwText = document.createElement('span');
      kwText.textContent = '카드 목록에서 키워드 태그로 표시 (1번 키워드 문항용)';
      kwWrap.append(kw, kwText);
      row2.append(editorField('글자 수 제한 (10~200자)', maxInput), kwWrap);
      grid.appendChild(row2);

      card.append(head, grid);
      list.appendChild(card);
    });

    $('qeCount').textContent = `${editState.draft.length} / ${EDIT_LIMITS.maxQuestions}개 문항`;
    $('qeAdd').disabled = editState.draft.length >= EDIT_LIMITS.maxQuestions;
    $('qeError').hidden = true;
    $('qeError').textContent = '';
  }

  function openEditor() {
    editState.draft = draftFromState();
    renderEditor();
    $('qeOverlay').hidden = false;
    setTimeout(() => {
      const first = $('qeList').querySelector('.qe-input');
      if (first) first.focus();
    }, 30);
  }

  function closeEditor() {
    editState.draft = [];
    $('qeOverlay').hidden = true;
    hideTip();
  }

  function editorError(message) {
    const box = $('qeError');
    box.textContent = message;
    box.hidden = false;
  }

  function validateDraft() {
    for (let i = 0; i < editState.draft.length; i += 1) {
      const q = editState.draft[i];
      if (!String(q.title || '').trim()) return `${i + 1}번째 문항의 질문 문구를 입력해 주세요.`;
      if (String(q.title).trim().length > EDIT_LIMITS.title) {
        return `${i + 1}번째 문항의 질문 문구는 ${EDIT_LIMITS.title}자까지 입력할 수 있습니다.`;
      }
      const max = Number(q.maxLength);
      if (!Number.isInteger(max) || max < 10 || max > 200) {
        return `${i + 1}번째 문항의 글자 수 제한은 10~200 사이의 숫자로 입력해 주세요.`;
      }
    }
    return '';
  }

  function applyQuestionsPayload(payload) {
    if (Array.isArray(payload.questions)) state.questions = payload.questions;
    if (typeof payload.currentQuestion === 'number') state.current = payload.currentQuestion;
    if (payload.counts) state.counts = payload.counts;
    if (typeof payload.total === 'number') state.total = payload.total;
    if (payload.keywordsByQuestion) state.keywordsByQuestion = { ...payload.keywordsByQuestion };
    if (state.questions.length) {
      state.current = clamp(0, state.current, state.questions.length - 1);
    }
    const validIds = new Set(state.questions.map((q) => q.id));
    state.responses = (state.responses || []).filter((r) => validIds.has(r.questionId));
  }

  async function saveEditor() {
    if (editState.saving) return;
    const error = validateDraft();
    if (error) {
      editorError(error);
      return;
    }

    editState.saving = true;
    const btn = $('qeSave');
    btn.disabled = true;
    btn.textContent = '저장 중…';
    try {
      const payload = {
        questions: editState.draft.map((q) => {
          const out = {
            label: String(q.label || '').trim(),
            title: String(q.title || '').trim(),
            short: String(q.short || '').trim(),
            hint: String(q.hint || '').trim(),
            placeholder: String(q.placeholder || '').trim(),
            maxLength: Number(q.maxLength),
            keywordsOnly: !!q.keywordsOnly
          };
          if (q.id) out.id = q.id;
          return out;
        })
      };
      const result = await api('/api/questions', { method: 'PUT', body: JSON.stringify(payload) });
      applyQuestionsPayload(result);
      lastNewId = null;
      renderAll();
      const removed = Number(result.removedResponses) || 0;
      closeEditor();
      toast(removed > 0 ? `문항을 저장했어요 (삭제된 문항의 응답 ${removed}개 정리)` : '문항을 저장했어요');
    } catch (err) {
      editorError(err.message || '문항을 저장하지 못했습니다.');
    } finally {
      editState.saving = false;
      btn.disabled = false;
      btn.textContent = '저장';
    }
  }

  /* ------------------------------------------------------------ utils */

  // 서버(lib/keywords.js)와 같은 구분자만 사용합니다. 띄어쓰기로는 나누지 않습니다.
  const splitKeywords = (text) =>
    String(text || '')
      .split(/[,，、·・\/|;:#\n\r\t]+/)
      .map((s) =>
        s
          .replace(/^[#\s"'`“”‘’([{<]+/u, '')
          .replace(/[.!?~…"'`“”‘’)\]}>\]]+$/u, '')
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter((s) => /[0-9A-Za-z가-힣]/.test(s));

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
  const nextFrame = (fn) =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16);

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

  /* 다채로운 24색 — 화이트 바탕 위에서 대비 4.5:1 이상(최저 약 5.0:1)을 확보하는
     비비드·딥 컬러 팔레트 (빨강 → 주황 → 노랑 → 초록 → 청록 → 파랑 → 보라 → 분홍) */
  const PALETTE = [
    '#b91c1c', '#c2410c', '#9a3412', '#b45309',
    '#854d0e', '#4d7c0f', '#15803d', '#166534',
    '#047857', '#065f46', '#0f766e', '#115e59',
    '#0e7490', '#155e75', '#0369a1', '#0c4a6e',
    '#1d4ed8', '#3730a3', '#4f46e5', '#6d28d9',
    '#7e22ce', '#a21caf', '#be185d', '#be123c'
  ];

  const cloudNodes = new Map(); // keyword(lower) -> { el, textEl, count, keyword }
  const wordColors = new Map(); // keyword(lower) -> color
  const colorUse = new Map(); // color -> 사용 횟수
  let tipTimer = null;
  let tipNode = null;
  let layoutState = { container: { w: 0, h: 0 }, scale: 1, gap: 0, items: [], centerWord: null };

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

  /* -------------------------------------------- 나선(방사형) 배치 레이아웃 엔진 */

  const CLOUD_FONT =
    '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, ' +
    '-apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif';

  let measureCtx; // undefined: 아직 시도 안 함 · null: 캔버스 없음
  const widthCache = new Map();

  function measurer() {
    if (measureCtx !== undefined) return measureCtx;
    try {
      const canvas = document.createElement('canvas');
      measureCtx = canvas.getContext('2d') || null;
    } catch (err) {
      measureCtx = null;
    }
    return measureCtx;
  }

  const isWideChar = (code) =>
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6);

  /** 캔버스를 쓸 수 없을 때(jsdom 등)의 글자 폭 근사 */
  function estimateWidth(text, px) {
    let units = 0;
    for (const ch of String(text)) {
      const code = ch.codePointAt(0);
      if (ch === ' ') units += 0.3;
      else if (isWideChar(code)) units += 1;
      else if (code >= 48 && code <= 57) units += 0.62;
      else if (code >= 65 && code <= 90) units += 0.68;
      else if (code >= 97 && code <= 122) units += 0.55;
      else units += 0.38;
    }
    return units * px;
  }

  function textWidth(text, px) {
    const key = `${px}|${text}`;
    const cached = widthCache.get(key);
    if (cached !== undefined) return cached;

    let width = 0;
    const ctx = measurer();
    if (ctx) {
      try {
        ctx.font = `800 ${px}px ${CLOUD_FONT}`;
        width = ctx.measureText(String(text)).width || 0;
      } catch (err) {
        width = 0;
      }
    }
    if (!width) width = estimateWidth(text, px);

    if (widthCache.size > 5000) widthCache.clear();
    widthCache.set(key, width);
    return width;
  }

  /**
   * 빈도에 따른 글자 크기(px). 1위가 가장 크고, 1회 단어는 읽을 만한 크기로 유지합니다.
   * 컨테이너 높이에 비례해 화면이 작으면 함께 작아집니다.
   */
  function fontSizeFor(count, maxCount, keyword, minPx, maxPx, pxCap) {
    const t = maxCount > 1 ? clamp(0, (count - 1) / (maxCount - 1), 1) : 0;
    const eased = maxCount > 1 ? Math.pow(t, 0.62) : 0.45;
    let px = minPx + (maxPx - minPx) * eased;

    const len = Array.from(keyword).length;
    // 긴 구절은 줄바꿈으로 배치되므로, 글자를 너무 작게 줄이지 않습니다.
    if (len > 6) px *= clamp(0.5, 14 / len, 1);
    return Math.min(pxCap, Math.max(9, px));
  }

  /**
   * 긴 구절 키워드는 한 줄에 다 들어가지 않으면 낱말 단위로 줄을 바꿉니다.
   * (단어 자체를 쪼개지는 않습니다 — 구절은 그대로 한 키워드입니다.)
   */
  function wrapKeyword(keyword, px, maxLineW) {
    const text = String(keyword);
    if (!maxLineW || textWidth(text, px) <= maxLineW) return [text];
    const words = text.split(' ');
    if (words.length < 2) return [text];

    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const next = `${current} ${words[i]}`;
      if (textWidth(next, px) <= maxLineW) {
        current = next;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  /** 단어(구절) 하나가 차지하는 박스(여백 포함). 겹침 판정과 배치에 같은 값을 씁니다.
   *  ×N 배지를 없앴으므로 단어 자체의 글자 폭만으로 박스를 계산합니다. */
  function boxFor(item, px, maxLineW) {
    const lines = wrapKeyword(item.keyword, px, maxLineW);
    const textW = Math.max(...lines.map((line) => textWidth(line, px)));
    return {
      px,
      lines,
      w: Math.max(px * 1.1, textW + px * 0.14) * 1.05,
      h: lines.length * px * 1.12
    };
  }

  function hits(x, y, halfW, halfH, placed) {
    for (let i = 0; i < placed.length; i += 1) {
      const p = placed[i];
      if (Math.abs(x - p.x) < halfW + p.w / 2 && Math.abs(y - p.y) < halfH + p.h / 2) {
        return true;
      }
    }
    return false;
  }

  /**
   * 타원형 나선(아르키메데스)을 따라 중심에서 바깥으로 빈 자리를 찾습니다.
   * 1위 단어는 정중앙(0,0)에 두고, 이후 단어는 이미 놓인 박스와 gap 만큼 떨어진
   * 가장 가까운 지점에 놓입니다.
   */
  function spiralPlace(boxes, availW, availH) {
    const n = boxes.length;
    const aspectX = clamp(1.05, (availW / Math.max(1, availH)) * 0.9, 2.1);
    const maxRadius = Math.hypot(availW, availH) * 0.95;
    const avgPx = boxes.reduce((sum, b) => sum + b.px, 0) / Math.max(1, n);
    const gap = clamp(4, avgPx * 0.16, 22);

    const placed = [{ x: 0, y: 0, w: boxes[0].w, h: boxes[0].h }];

    for (let i = 1; i < n; i += 1) {
      const box = boxes[i];
      const halfW = box.w / 2 + gap;
      const halfH = box.h / 2 + gap;
      const growth = clamp(3, Math.min(box.w, box.h) * 0.42, 12); // 반지름 증가율(px/rad)
      const arcStep = clamp(4, Math.min(box.w, box.h) * 0.3, 14);

      let spot = null;
      let theta = 0;
      let guard = 0;
      while (guard < 9000) {
        guard += 1;
        const r = growth * theta;
        if (r > maxRadius) break;
        const x = Math.cos(theta) * r * aspectX;
        const y = Math.sin(theta) * r;
        if (!hits(x, y, halfW, halfH, placed)) {
          spot = { x, y };
          break;
        }
        theta += Math.max(0.02, Math.min(1.1, arcStep / Math.max(r, 1)));
      }

      if (!spot) {
        // 안전망: 나선 안에서 자리를 못 찾으면 오른쪽으로 이어 붙입니다.
        let right = -Infinity;
        for (const p of placed) right = Math.max(right, p.x + p.w / 2);
        spot = { x: right + halfW, y: 0 };
      }

      placed.push({ x: spot.x, y: spot.y, w: box.w, h: box.h });
    }

    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const p of placed) {
      left = Math.min(left, p.x - p.w / 2);
      right = Math.max(right, p.x + p.w / 2);
      top = Math.min(top, p.y - p.h / 2);
      bottom = Math.max(bottom, p.y + p.h / 2);
    }

    return {
      placed,
      bbox: { left, right, top, bottom, w: right - left, h: bottom - top },
      gap,
      aspectX
    };
  }

  /** 컨테이너를 재고(숨김 상태면 화면 크기로 근사) 배치 결과의 좌표를 계산합니다. */
  function measureContainer() {
    const box = $('cloud');
    let w = box ? box.clientWidth : 0;
    let h = box ? box.clientHeight : 0;
    if (!w || !h) {
      const rect = box ? box.getBoundingClientRect() : { width: 0, height: 0 };
      w = w || rect.width;
      h = h || rect.height;
    }
    if (w < 80 || h < 80) {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      w = Math.max(320, vw - Math.max(32, vw * 0.06));
      h = Math.max(200, vh * 0.55);
    }
    return { w: Math.round(w), h: Math.round(h) };
  }

  /**
   * 배치 전체 계산: 글자 크기 → 나선 배치 → 컨테이너에 맞게 축소/확대(fit) →
   * 그룹 중심을 컨테이너 정중앙으로 오프셋 보정.
   */
  function computeCloudLayout(list, width, height) {
    const pad = Math.round(clamp(6, Math.min(width, height) * 0.022, 20));
    const availW = Math.max(60, width - pad * 2);
    const availH = Math.max(60, height - pad * 2);

    const maxCount = list.reduce((max, item) => Math.max(max, item.count), 1);
    const minPx = clamp(11, height * 0.034, 26);
    const maxPx = clamp(30, height * 0.155, 92);
    const pxCap = Math.min(height * 0.42, 168);
    const base = list.map((item) =>
      fontSizeFor(item.count, maxCount, item.keyword, minPx, maxPx, pxCap)
    );

    const attempt = (scale) => {
      const maxLineW = Math.max(90, availW * 0.62);
      const boxes = list.map((item, i) =>
        boxFor(item, Math.max(8, Math.min(pxCap, base[i] * scale)), maxLineW)
      );
      const result = spiralPlace(boxes, availW, availH);
      return {
        ...result,
        boxes,
        scale,
        fill: Math.min(availW / Math.max(1, result.bbox.w), availH / Math.max(1, result.bbox.h))
      };
    };

    let scale = 1;
    let layout = attempt(scale);

    // 컨테이너를 넘치면 잘리지 않을 때까지 비율을 줄입니다.
    let guard = 0;
    while (layout.fill < 1 && guard < 9) {
      const next = Math.max(0.14, scale * Math.max(0.4, layout.fill * 0.96));
      if (Math.abs(next - scale) < 0.008) break;
      scale = next;
      layout = attempt(scale);
      guard += 1;
    }

    // 단어가 적어 여백이 크면 조금 키워 화면을 채웁니다.
    guard = 0;
    while (layout.fill > 1.12 && scale < 1.4 && guard < 6) {
      const next = Math.min(1.4, scale * Math.min(1.25, Math.sqrt(layout.fill) * 0.95));
      if (next <= scale + 0.01) break;
      const grown = attempt(next);
      if (grown.fill < 1) break;
      scale = next;
      layout = grown;
      guard += 1;
    }

    // 그룹 전체가 컨테이너 안에 들어오도록 하되, 여유가 있는 축에서는
    // 1위 단어(나선 중심, spot=0)를 컨테이너 정중앙에 맞춥니다.
    // (그룹이 꽉 채운 축에서는 클램프되어 컨테이너 밖으로 나가지 않습니다.)
    const centerX = pad + availW / 2;
    const centerY = pad + availH / 2;
    const dx = clamp(pad - layout.bbox.left, centerX, width - pad - layout.bbox.right);
    const dy = clamp(pad - layout.bbox.top, centerY, height - pad - layout.bbox.bottom);

    const items = list.map((item, i) => {
      const spot = layout.placed[i];
      const box = layout.boxes[i];
      return {
        keyword: item.keyword,
        count: item.count,
        px: Math.round(box.px * 10) / 10,
        lines: box.lines,
        x: spot.x + dx,
        y: spot.y + dy,
        w: box.w,
        h: box.h
      };
    });

    return { items, scale, gap: layout.gap, pad, width, height };
  }

  function tipText(node) {
    return `‘${node.keyword}’ · ${node.count}회`;
  }

  /** 단어 위에 뜨는 횟수 툴팁. hover(pointerenter)에서는 머무는 동안 계속 보이고,
   *  터치·클릭으로 열었을 때만 잠시 뒤 자동으로 닫힙니다. */
  function showTip(el, node, { autoHide = false } = {}) {
    const tip = $('wcTip');
    tipNode = node;
    tip.textContent = tipText(node);
    tip.hidden = false;
    const rect = el.getBoundingClientRect();
    const tipW = tip.offsetWidth || 0;
    const margin = tipW ? tipW / 2 + 8 : 16;
    const left = clamp(margin, rect.left + rect.width / 2, window.innerWidth - margin);
    tip.style.left = `${Math.round(left)}px`;
    const below = rect.top < 56;
    tip.classList.toggle('is-below', below);
    tip.style.top = `${Math.round(below ? Math.max(8, rect.bottom + 10) : Math.max(8, rect.top - 10))}px`;
    clearTimeout(tipTimer);
    if (autoHide) tipTimer = setTimeout(hideTip, 2800);
  }

  function hideTip() {
    clearTimeout(tipTimer);
    tipNode = null;
    const tip = $('wcTip');
    tip.hidden = true;
    tip.classList.remove('is-below');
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

    // 단어 옆 ×N 배지는 표시하지 않습니다. 횟수는 hover 툴팁으로만 보입니다.
    el.append(textEl);

    const node = { el, textEl, count: null, keyword: item.keyword };

    el.addEventListener('pointerenter', () => showTip(el, node));
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('focus', () => showTip(el, node));
    el.addEventListener('blur', hideTip);
    el.addEventListener('click', () => showTip(el, node, { autoHide: true }));

    return node;
  }

  function applyWord(node, item) {
    node.el.style.color = colorFor(item.keyword);
    node.el.dataset.count = String(item.count);
    node.el.setAttribute('aria-label', `${item.keyword}, ${item.count}회`);
    // hover 툴팁이 떠 있는 단어의 횟수가 바뀌면 툴팁 숫자도 바로 갱신합니다.
    if (tipNode === node) $('wcTip').textContent = tipText({ keyword: item.keyword, count: item.count });
  }

  function clearCloud() {
    cloudNodes.clear();
    const box = $('cloud');
    if (box) box.textContent = '';
    hideTip();
    layoutState = { container: measureContainer(), scale: 1, gap: 0, items: [], centerWord: null };
  }

  /** 계산된 좌표·글자 크기를 DOM에 반영합니다. 기존 노드는 그대로 두고 스타일만 바꿔
   *  CSS transition 으로 left/top/font-size 가 부드럽게 이어집니다. */
  function applyCloudLayout(ordered) {
    const box = measureContainer();
    const computed = computeCloudLayout(ordered, box.w, box.h);

    computed.items.forEach((item) => {
      const node = cloudNodes.get(item.keyword.toLowerCase());
      if (!node) return;
      node.px = item.px;
      node.el.style.left = `${item.x.toFixed(1)}px`;
      node.el.style.top = `${item.y.toFixed(1)}px`;
      node.el.style.fontSize = `${item.px}px`;
      const label = item.lines && item.lines.length ? item.lines.join('\n') : item.keyword;
      if (node.textEl.textContent !== label) node.textEl.textContent = label;
      node.el.classList.toggle('is-multiline', !!(item.lines && item.lines.length > 1));
    });

    layoutState = {
      container: { w: computed.width, h: computed.height },
      scale: Math.round(computed.scale * 1000) / 1000,
      gap: Math.round(computed.gap * 100) / 100,
      items: computed.items.map((item) => ({
        keyword: item.keyword,
        count: item.count,
        px: item.px,
        lines: item.lines,
        x: Math.round(item.x * 10) / 10,
        y: Math.round(item.y * 10) / 10,
        w: Math.round(item.w * 10) / 10,
        h: Math.round(item.h * 10) / 10
      })),
      centerWord: computed.items.length ? computed.items[0].keyword : null
    };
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

    // 빈도 내림차순(동률은 이름순) — 1위가 정중앙에 옵니다.
    const ordered = list
      .slice()
      .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'ko'));

    const alive = new Set();

    ordered.forEach((item) => {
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
      applyWord(node, item);
      if (previous !== null && item.count > previous) pulseWord(node);
    });

    for (const [key, node] of [...cloudNodes.entries()]) {
      if (alive.has(key)) continue;
      cloudNodes.delete(key);
      node.el.classList.remove('is-new');
      node.el.classList.add('is-leaving');
      setTimeout(() => node.el.remove(), 340);
    }

    applyCloudLayout(ordered);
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
    // 먼저 보이게 한 뒤에 그려야 실제 컨테이너 크기로 중앙 배치가 계산됩니다.
    updateSectionVisibility();
    if (state.view === VIEW_CARDS) {
      renderCards();
    } else {
      renderCloud({ rebuild: true });
      nextFrame(() => renderCloud());
    }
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
      case 'questions':
        applyQuestionsPayload(payload);
        lastNewId = null;
        renderAll();
        if ($('qeOverlay').hidden) toast('문항이 수정되었어요');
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
          data.keywordsByQuestion || data.keywords,
          data.questions
        ]);
        if (signature === lastSignature) return;
        lastSignature = signature;

        const questionsChanged = JSON.stringify(data.questions) !== JSON.stringify(state.questions);
        const questionChanged = data.currentQuestion !== state.current;
        state.questions = data.questions;
        state.current = data.currentQuestion;
        state.counts = data.counts;
        state.total = data.total;
        state.responses = data.responses;
        state.keywordsByQuestion = data.keywordsByQuestion || {};

        if (questionChanged || questionsChanged) {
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
        data.keywordsByQuestion || data.keywords,
        data.questions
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

    $('btnEditQuestions').addEventListener('click', openEditor);
    $('qeClose').addEventListener('click', closeEditor);
    $('qeCancel').addEventListener('click', closeEditor);
    $('qeSave').addEventListener('click', saveEditor);
    $('qeAdd').addEventListener('click', () => {
      if (editState.draft.length >= EDIT_LIMITS.maxQuestions) return;
      editState.draft.push(blankQuestion());
      renderEditor();
      const cards = $('qeList').querySelectorAll('.qe-card');
      const last = cards[cards.length - 1];
      if (last) {
        if (last.scrollIntoView) last.scrollIntoView({ block: 'nearest' });
        const input = last.querySelector('.qe-input');
        if (input) input.focus();
      }
    });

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
      // 문항 편집 모달이 열려 있으면 슬라이드 단축키를 막고 Esc 로만 닫습니다.
      if (!$('qeOverlay').hidden) {
        if (event.key === 'Escape') closeEditor();
        return;
      }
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
      // 전체화면 전환 직후에는 컨테이너 크기가 아직 반영되지 않을 수 있어 한 번 더 맞춥니다.
      setTimeout(() => renderCloud(), 160);
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => renderCloud(), 180);
    });

    // 컨테이너 자체의 크기 변화(창 크기·레이아웃 변경)도 중앙 배치를 다시 계산합니다.
    if ('ResizeObserver' in window) {
      let observerFrame = null;
      const observer = new ResizeObserver(() => {
        if (observerFrame) return;
        observerFrame = nextFrame(() => {
          observerFrame = null;
          renderCloud();
        });
      });
      observer.observe($('cloudWrap'));
    }

    // 웹폰트가 늦게 도착하면 글자 폭이 달라지므로 한 번 다시 배치합니다.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => renderCloud()).catch(() => {});
    }

    // 검증용: 현재 배치 좌표·박스 크기를 그대로 돌려줍니다.
    window.__wcLayout = () => JSON.parse(JSON.stringify(layoutState));

    window.addEventListener('scroll', hideTip, true);

    window.addEventListener('beforeunload', () => {
      source?.close();
      stopPolling();
    });
  }

  boot();
})();
