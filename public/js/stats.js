'use strict';

/* 통계 · PDF 리포트 */
(function () {
  const $ = (id) => document.getElementById(id);

  let source = null;
  let pending = false;

  const fmtDateTime = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const fmtDateLong = (iso) => {
    const d = new Date(iso);
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${days[d.getDay()]})`;
  };

  const fmtTime = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderSummary(data) {    $('metaDate').textContent = fmtDateLong(data.generatedAt);
    $('metaTotal').textContent = String(data.total);
    $('metaGenerated').textContent = `집계 ${fmtDateTime(data.generatedAt)}`;
    $('footGenerated').textContent = fmtDateTime(data.generatedAt);
    $('totalBig').textContent = String(data.total);

    const grid = $('summaryGrid');
    grid.textContent = '';
    data.questions.forEach((q) => {
      const card = el('div', 'summary-card');
      const top = el('div', 'sc-top');
      top.append(el('span', 'sc-q', `Q${q.index + 1}`), el('span', 'sc-n', String(q.count)));
      card.append(top, el('span', 'sc-title', q.title));
      grid.appendChild(card);
    });
  }

  /** 키워드 빈도 막대 목록 (전체 순위·문항별 공통) */
  function buildBars(list, { compact = false, emptyText = '아직 집계할 키워드가 없습니다.' } = {}) {
    const box = el('div', compact ? 'bars q-bars' : 'bars');
    if (!list || !list.length) {
      box.appendChild(el('p', 'bars-empty', emptyText));
      return box;
    }

    const max = list[0].count || 1;
    list.forEach((item) => {
      const row = el('div', 'bar-row');
      const label = el('span', 'bar-label', item.keyword);
      label.title = item.keyword;
      const track = el('div', 'bar-track');
      const fill = el('div', 'bar-fill');
      fill.style.width = `${Math.max(3, (item.count / max) * 100)}%`;
      if (item.count === max) fill.classList.add('is-top');
      track.appendChild(fill);
      row.append(label, track, el('span', 'bar-count', String(item.count)));
      box.appendChild(row);
    });
    return box;
  }

  function renderBars(list) {
    const box = $('keywordBars');
    box.textContent = '';
    box.appendChild(
      buildBars(list, {
        emptyText: '아직 집계할 키워드가 없습니다. 응답이 2개 이상 모이면 표시됩니다.'
      })
    );
  }

  function renderQuestions(data) {
    const box = $('questionBlocks');
    box.textContent = '';

    data.questions.forEach((q) => {
      const section = el('section', 'q-section');

      const head = el('div', 'q-head');
      head.append(
        el('span', 'q-badge', `Q${q.index + 1}`),
        el('h2', 'q-title', q.title),
        el('span', 'q-pill', `응답 ${q.count}개`)
      );
      section.appendChild(head);

      if (q.keywords && q.keywords.length) {
        section.appendChild(
          buildBars(q.keywords.slice(0, 10), {
            compact: true,
            emptyText: '이 문항은 아직 키워드가 모이지 않았습니다.'
          })
        );
      }

      if (!q.answers.length) {
        section.appendChild(el('p', 'answers-empty', '이 문항에는 아직 응답이 없습니다.'));
      } else {
        const list = el('ol', 'answers');
        q.answers.forEach((answer, i) => {
          const item = el('li', 'answer-item');
          item.appendChild(el('span', 'answer-num', String(i + 1)));
          const body = el('div');
          body.appendChild(el('p', 'answer-text', answer.text));
          const time = fmtTime(answer.createdAt);
          if (time) body.appendChild(el('span', 'answer-time', time));
          item.appendChild(body);
          list.appendChild(item);
        });
        section.appendChild(list);
      }

      box.appendChild(section);
    });
  }

  async function load({ silent } = {}) {
    try {
      const res = await fetch('/api/stats', { cache: 'no-store' });
      if (!res.ok) throw new Error('불러오기 실패');
      const data = await res.json();
      renderSummary(data);
      renderBars(data.keywordRanking);
      renderQuestions(data);
      $('stamp').textContent = `집계 ${fmtDateTime(data.generatedAt)}`;
      $('stale').hidden = true;
      pending = false;
      if (!silent) $('refreshBtn').disabled = false;
    } catch (err) {
      $('stamp').textContent = '불러오지 못했어요';
      if (!silent) window.alert('통계를 불러오지 못했습니다. 서버가 실행 중인지 확인해 주세요.');
    }
  }

  function connect() {
    if (!('EventSource' in window)) return;
    source = new EventSource('/api/stream');
    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (['response', 'delete', 'reset', 'questions'].includes(payload.type)) {
          pending = true;
          $('stale').hidden = false;
        }
      } catch (err) {
        /* ignore */
      }
    };
  }

  $('printBtn').addEventListener('click', () => window.print());
  $('refreshBtn').addEventListener('click', () => load());
  $('staleBtn').addEventListener('click', () => load());

  // 인쇄 직전에는 최신 데이터로 한 번 더 맞춰 둡니다.
  window.addEventListener('beforeprint', () => {
    if (pending) load({ silent: true });
  });

  load();
  connect();

  window.addEventListener('beforeunload', () => source?.close());
})();
