'use strict';

const path = require('path');
const express = require('express');
const QRCode = require('qrcode');

const questionsStore = require('./lib/questions');
const { QUESTIONS, getQuestion, getQuestionByIndex, publicQuestions } = questionsStore;
const store = require('./lib/store');
const { topKeywordsForQuestion, keywordRanking, keywordRankings, keywordsForAnswer } = require('./lib/keywords');
const sse = require('./lib/sse');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const KEYWORD_LIMIT_PRESENTER = 40;
const KEYWORD_LIMIT_STATS = 12;

const app = express();
app.set('trust proxy', true); // Render/프록시 뒤에서 https 주소를 올바르게 만들기 위해
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

/* ------------------------------------------------------------- helpers */

function countsByQuestion() {
  const result = {};
  for (const q of QUESTIONS) result[q.id] = 0;
  for (const r of store.getState().responses) {
    if (result[r.questionId] !== undefined) result[r.questionId] += 1;
  }
  return result;
}

function currentQuestion() {
  return QUESTIONS[store.getState().currentQuestion] || QUESTIONS[0];
}

function statePayload() {
  const state = store.getState();
  const counts = countsByQuestion();
  return {
    questions: publicQuestions(),
    currentQuestion: state.currentQuestion,
    question: currentQuestion(),
    counts,
    total: state.responses.length,
    responses: state.responses,
    ...keywordPayload(KEYWORD_LIMIT_PRESENTER),
    updatedAt: new Date().toISOString()
  };
}

function broadcast(payload) {
  sse.broadcast(payload);
}

function snapshotCounts() {
  return { counts: countsByQuestion(), total: store.getState().responses.length };
}

/** 모든 문항의 키워드 빈도 랭킹 + 현재 문항의 랭킹 */
function keywordPayload(limit = KEYWORD_LIMIT_PRESENTER) {
  const responses = store.getState().responses;
  const byQuestion = keywordRankings(responses, QUESTIONS.map((q) => q.id), limit);
  const question = currentQuestion();
  return {
    keywords: byQuestion[question.id] || [],
    keywordsByQuestion: byQuestion
  };
}

function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

function charLength(text) {
  return Array.from(text).length;
}

/**
 * 답변 텍스트 정리.
 * 줄바꿈은 키워드 구분자로 쓰이므로 지우지 않고 그대로 살립니다.
 * (공백·탭만 1칸으로 정리하고, 빈 줄은 버립니다.)
 */
function normalizeAnswer(raw) {
  return String(raw == null ? '' : raw)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00A0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function csvCell(value) {
  const text = String(value == null ? '' : value);
  return `"${text.replace(/"/g, '""')}"`;
}

/* -------------------------------------------------------------- routes */

app.get('/healthz', (req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()), clients: sse.count() });
});

// 발표자 슬라이드
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 참여자 모바일
app.get('/join', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'join.html'));
});

// 통계 · PDF
app.get('/stats', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'stats.html'));
});

app.get('/api/questions', (req, res) => {
  res.json({ questions: publicQuestions() });
});

// 문항 수정·추가·삭제 (발표자 화면의 문항 편집 도구) → 저장 후 모든 화면에 실시간 반영
app.put('/api/questions', async (req, res, next) => {
  try {
    const body = req.body || {};
    const stateBefore = store.getState();
    const currentIdBefore = (QUESTIONS[stateBefore.currentQuestion] || QUESTIONS[0]).id;
    const currentIndexBefore = stateBefore.currentQuestion;

    // validate + replace (기존 문항 id 유지, 새 문항은 qN 새 id 발급)
    const { removedIds } = questionsStore.replaceQuestions(body.questions);

    // 삭제된 문항에 달린 응답은 함께 정리 (호환 깨짐 방지)
    const removedResponses = store.removeResponsesForQuestionIds(removedIds);

    // 현재 문항을 같은 id 로 유지하되, 삭제됐으면 같은 자리의 다음 문항으로
    let current = QUESTIONS.findIndex((q) => q.id === currentIdBefore);
    if (current < 0) {
      current = Math.min(Math.max(0, currentIndexBefore), QUESTIONS.length - 1);
    }

    await store.setCurrentQuestion(current); // 응답 정리 + 현재 문항을 responses.json 에 저장
    await questionsStore.persist(); // data/questions.json 에 저장

    const payload = {
      type: 'questions',
      questions: publicQuestions(),
      currentQuestion: current,
      question: currentQuestion(),
      ...snapshotCounts(),
      ...keywordPayload()
    };
    broadcast(payload);
    res.json({
      ok: true,
      questions: publicQuestions(),
      currentQuestion: current,
      question: currentQuestion(),
      removedResponses,
      ...snapshotCounts(),
      ...keywordPayload()
    });
  } catch (err) {
    next(err);
  }
});

// 현재 상태(문항, 응답 전체, 집계, 키워드)
app.get('/api/state', (req, res) => {
  res.json(statePayload());
});

// 응답 목록 (문항 필터 가능)
app.get('/api/responses', (req, res) => {
  const questionId = req.query.questionId ? String(req.query.questionId) : null;
  if (questionId && !getQuestion(questionId)) {
    return res.status(400).json({ error: 'unknown_question', message: '없는 문항입니다.' });
  }
  const list = store.listResponses(questionId || undefined);
  res.json({ total: list.length, counts: countsByQuestion(), responses: list });
});

// 응답 등록
app.post('/api/responses', (req, res) => {
  const body = req.body || {};
  if (body.questionId !== undefined && body.questionId !== null && !getQuestion(body.questionId)) {
    return res.status(400).json({ error: 'unknown_question', message: '없는 문항입니다.' });
  }
  const question = getQuestion(body.questionId) || currentQuestion();
  const raw = typeof body.text === 'string' ? body.text : '';

  const text = normalizeAnswer(raw);
  if (!text) {
    return res.status(400).json({ error: 'empty_text', message: '답변을 입력해 주세요.' });
  }
  if (charLength(text) > question.maxLength) {
    return res.status(400).json({
      error: 'too_long',
      message: `답변은 ${question.maxLength}자까지 적을 수 있어요.`
    });
  }

  const record = store.addResponse(question.id, text);
  broadcast({
    type: 'response',
    response: record,
    ...snapshotCounts(),
    ...keywordPayload()
  });
  res.status(201).json({ ok: true, response: record, ...snapshotCounts() });
});

// 응답 삭제 (발표자 화면 부적절 응답 정리)
app.delete('/api/responses/:id', (req, res) => {
  const removed = store.removeResponse(String(req.params.id));
  if (!removed) {
    return res.status(404).json({ error: 'not_found', message: '이미 삭제되었거나 없는 응답입니다.' });
  }
  broadcast({ type: 'delete', id: removed.id, ...snapshotCounts(), ...keywordPayload() });
  res.json({ ok: true, removed, ...snapshotCounts(), ...keywordPayload() });
});

// 전체 초기화 (초기화 전 데이터는 data/backups/ 에 자동 백업)
app.post('/api/reset', async (req, res, next) => {
  try {
    const removed = await store.resetResponses();
    broadcast({ type: 'reset', removed, ...snapshotCounts(), ...keywordPayload() });
    res.json({ ok: true, removed, ...snapshotCounts() });
  } catch (err) {
    next(err);
  }
});

// 현재 문항 변경 (발표자 슬라이드 이동 → 참여자 화면 동기화)
app.post('/api/question', async (req, res, next) => {
  try {
    const body = req.body || {};
    let target = null;
    if (body.index !== undefined) target = getQuestionByIndex(body.index);
    else if (body.questionId !== undefined) target = getQuestion(body.questionId);
    else if (body.direction === 'next') target = getQuestionByIndex(store.getState().currentQuestion + 1);
    else if (body.direction === 'prev') target = getQuestionByIndex(store.getState().currentQuestion - 1);

    if (!target) {
      return res.status(400).json({ error: 'bad_question', message: '이동할 문항을 확인해 주세요.' });
    }

    await store.setCurrentQuestion(target.index);
    broadcast({
      type: 'question',
      currentQuestion: target.index,
      question: target,
      ...snapshotCounts(),
      ...keywordPayload()
    });
    res.json({ ok: true, currentQuestion: target.index, question: target });
  } catch (err) {
    next(err);
  }
});

// 통계 화면용 집계
app.get('/api/stats', (req, res) => {
  const state = store.getState();
  const counts = countsByQuestion();
  const perQuestion = QUESTIONS.map((q) => {
    const answers = state.responses
      .filter((r) => r.questionId === q.id)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return {
      id: q.id,
      index: q.index,
      label: q.label,
      title: q.title,
      count: answers.length,
      keywords: topKeywordsForQuestion(state.responses, q.id, KEYWORD_LIMIT_STATS),
      answers: answers.map((r) => ({
        id: r.id,
        text: r.text,
        createdAt: r.createdAt,
        keywords: keywordsForAnswer(q, r.text)
      }))
    };
  });

  res.json({
    generatedAt: new Date().toISOString(),
    total: state.responses.length,
    counts,
    keywordRanking: keywordRanking(state.responses, 20),
    questions: perQuestion
  });
});

// CSV 다운로드 (엑셀에서 한글이 깨지지 않도록 UTF-8 BOM 포함)
app.get('/api/export.csv', (req, res) => {
  const state = store.getState();
  const rows = [['번호', '문항 번호', '문항', '답변', '제출 시각']];
  const sorted = state.responses
    .slice()
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

  sorted.forEach((r, i) => {
    const q = getQuestion(r.questionId);
    rows.push([
      i + 1,
      q ? `Q${q.index + 1}` : r.questionId,
      q ? q.title : '',
      r.text,
      new Date(r.createdAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })
    ]);
  });

  const csv = '\ufeff' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  const stamp = new Date().toISOString().slice(0, 10);
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="saeirum-qna-${stamp}.csv"`,
    'Cache-Control': 'no-store'
  });
  res.send(csv);
});

// 참여 링크 QR (DataURL + SVG). 주소는 접속한 도메인을 그대로 사용합니다.
app.get('/api/qr', async (req, res, next) => {
  try {
    const target = req.query.target === 'stats' ? '/stats' : '/join';
    const url = `${baseUrl(req)}${target}`;
    const size = Math.min(Math.max(Number(req.query.size) || 360, 120), 1024);
    const options = {
      margin: 1,
      width: size,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' }
    };
    const [dataUrl, svg] = await Promise.all([
      QRCode.toDataURL(url, options),
      QRCode.toString(url, { ...options, type: 'svg' })
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({ url, dataUrl, svg });
  } catch (err) {
    next(err);
  }
});

// SSE 실시간 스트림
app.get('/api/stream', sse.handler);

/* -------------------------------------------------- static & fallback */

app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0, etag: true }));

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'not_found', message: '없는 API 주소입니다.' });
});

app.use((req, res) => {
  res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><title>404</title>' +
    '<p style="font-family:sans-serif;padding:24px">페이지를 찾을 수 없습니다. <a href="/">발표자 화면</a> · <a href="/join">참여자 화면</a> · <a href="/stats">통계</a></p>');
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || 500;
  // 4xx 는 사용자 입력 오류이므로 서버 오류 로그로 남기지 않습니다.
  if (status >= 500) console.error('[server] 오류:', err.message);
  if (res.headersSent) return res.end();
  res.status(status).json({
    error: err.code || (status === 500 ? 'server_error' : 'bad_request'),
    message: status === 500 ? '서버에서 문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.' : err.message
  });
});

/* -------------------------------------------------------------- listen */

const server = app.listen(PORT, HOST, () => {
  const counts = countsByQuestion();
  console.log('');
  console.log('  새이룸 청년부 연말 Q&A');
  console.log(`  ├ 발표자 화면  http://localhost:${PORT}/`);
  console.log(`  ├ 참여자 화면  http://localhost:${PORT}/join`);
  console.log(`  └ 통계·PDF     http://localhost:${PORT}/stats`);
  console.log(`  데이터: ${store.DATA_FILE}`);
  console.log(`  현재 응답: ${store.getState().responses.length}건 (${Object.entries(counts).map(([k, v]) => `${k.toUpperCase()} ${v}`).join(' · ')})`);
  console.log('');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`포트 ${PORT} 이(가) 이미 사용 중입니다. PORT 환경변수를 바꿔 실행해 주세요. 예: PORT=4000 npm start`);
  } else {
    console.error('[server] 시작 실패:', err);
  }
  process.exit(1);
});

// 종료 신호 시 대기 중인 파일 저장을 마치고 정리
function shutdown(signal) {
  console.log(`\n[server] ${signal} 수신, 정리 중...`);
  store.persist().finally(() => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = app;
