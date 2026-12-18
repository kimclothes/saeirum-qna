'use strict';

/**
 * JSON 파일 영구 저장소.
 * - data/responses.json 한 파일에 현재 문항과 응답 전체를 보관합니다.
 * - 저장은 임시 파일에 쓴 뒤 rename 하는 방식(원자적 교체)이라, 저장 도중 꺼져도
 *   파일이 반쯤 쓰인 상태로 깨지지 않습니다.
 * - 초기화(reset) 시 기존 응답은 data/backups/ 에 타임스탬프 파일로 남겨 둡니다.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { getQuestion, QUESTIONS } = require('./questions');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'responses.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const MAX_RESPONSES = 5000;
const KEEP_BACKUPS = 10;

const state = {
  currentQuestion: 0,
  responses: []
};

let writeQueue = Promise.resolve();

/* ------------------------------------------------------------------ load */

function sanitize(parsed) {
  const next = { currentQuestion: 0, responses: [] };
  if (!parsed || typeof parsed !== 'object') return next;

  const maxIndex = Math.max(0, QUESTIONS.length - 1);
  const idx = Number(parsed.currentQuestion);
  if (Number.isInteger(idx) && idx >= 0 && idx <= maxIndex) next.currentQuestion = idx;

  const list = Array.isArray(parsed.responses) ? parsed.responses : [];
  next.responses = list
    .filter((r) => r && getQuestion(r.questionId) && typeof r.text === 'string' && r.text.trim())
    .slice(0, MAX_RESPONSES)
    .map((r) => ({
      id: typeof r.id === 'string' && r.id ? r.id : crypto.randomUUID(),
      questionId: r.questionId,
      text: r.text,
      createdAt: r.createdAt || new Date().toISOString()
    }));

  return next;
}

function load() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
      return;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8').trim();
    const parsed = raw ? JSON.parse(raw) : null;
    Object.assign(state, sanitize(parsed));
    console.log(`[store] 응답 ${state.responses.length}건, 현재 문항 Q${state.currentQuestion + 1} 로드`);
  } catch (err) {
    console.error('[store] 데이터 파일을 읽지 못했습니다. 빈 상태로 시작합니다:', err.message);
    // 깨진 파일은 지우지 않고 옆에 남겨 둡니다.
    try {
      fs.renameSync(DATA_FILE, `${DATA_FILE}.broken-${Date.now()}`);
    } catch (_) {
      /* ignore */
    }
    Object.assign(state, { currentQuestion: 0, responses: [] });
  }
}

/* --------------------------------------------------------------- persist */

function persist() {
  const snapshot = JSON.stringify(state, null, 2) + '\n';
  writeQueue = writeQueue
    .then(async () => {
      await fs.promises.mkdir(DATA_DIR, { recursive: true });
      const tmp = `${DATA_FILE}.tmp`;
      await fs.promises.writeFile(tmp, snapshot, 'utf8');
      await fs.promises.rename(tmp, DATA_FILE);
    })
    .catch((err) => {
      console.error('[store] 저장 실패:', err.message);
    });
  return writeQueue;
}

/* ------------------------------------------------------------------- api */

function getState() {
  return state;
}

function counts() {
  const result = {};
  for (const q of QUESTIONS) result[q.id] = 0;
  for (const r of state.responses) {
    if (result[r.questionId] !== undefined) result[r.questionId] += 1;
  }
  return result;
}

/** 문항이 삭제되었을 때 그 문항에 달린 응답을 정리합니다. (저장은 호출한 쪽에서) */
function removeResponsesForQuestionIds(questionIds) {
  const ids = new Set(questionIds || []);
  if (!ids.size) return 0;
  const before = state.responses.length;
  state.responses = state.responses.filter((r) => !ids.has(r.questionId));
  return before - state.responses.length;
}

function listResponses(questionId) {
  if (!questionId) return state.responses.slice();
  return state.responses.filter((r) => r.questionId === questionId);
}

function findResponse(id) {
  return state.responses.find((r) => r.id === id) || null;
}

function addResponse(questionId, text) {
  if (state.responses.length >= MAX_RESPONSES) {
    const err = new Error('응답이 너무 많습니다. 발표자 화면에서 초기화해 주세요.');
    err.status = 429;
    throw err;
  }
  const record = {
    id: crypto.randomUUID(),
    questionId,
    text,
    createdAt: new Date().toISOString()
  };
  state.responses.push(record);
  persist();
  return record;
}

function removeResponse(id) {
  const index = state.responses.findIndex((r) => r.id === id);
  if (index === -1) return null;
  const [removed] = state.responses.splice(index, 1);
  persist();
  return removed;
}

async function setCurrentQuestion(index) {
  state.currentQuestion = index;
  await persist();
  return index;
}

async function pruneBackups() {
  const entries = await fs.promises.readdir(BACKUP_DIR).catch(() => []);
  const files = entries.filter((f) => f.endsWith('.json')).sort();
  const extra = files.slice(0, Math.max(0, files.length - KEEP_BACKUPS));
  for (const f of extra) {
    await fs.promises.unlink(path.join(BACKUP_DIR, f)).catch(() => {});
  }
}

async function resetResponses() {
  const removedCount = state.responses.length;
  if (removedCount > 0) {
    try {
      await fs.promises.mkdir(BACKUP_DIR, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = path.join(BACKUP_DIR, `responses-${stamp}.json`);
      await fs.promises.writeFile(file, JSON.stringify(state, null, 2) + '\n', 'utf8');
      await pruneBackups();
      console.log(`[store] 초기화 전 응답 ${removedCount}건을 ${file} 에 백업했습니다.`);
    } catch (err) {
      console.error('[store] 백업 실패(초기화는 계속 진행):', err.message);
    }
  }
  state.responses = [];
  await persist();
  return removedCount;
}

load();

module.exports = {
  DATA_FILE,
  BACKUP_DIR,
  MAX_RESPONSES,
  getState,
  counts,
  listResponses,
  findResponse,
  addResponse,
  removeResponse,
  removeResponsesForQuestionIds,
  setCurrentQuestion,
  resetResponses,
  persist
};
