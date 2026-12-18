'use strict';

/**
 * 문항 저장소 — 문항은 이제 서버에서 동적으로 관리합니다.
 *
 * - data/questions.json 에 문항 목록을 영구 저장합니다.
 * - 파일이 없거나 읽을 수 없으면 기본 4개 문항으로 자동 초기화합니다.
 * - QUESTIONS 배열은 다른 모듈(server / store / keywords)이 require 시점에
 *   참조하므로, 문항이 바뀌어도 배열 자체를 새로 만들지 않고 내용만 제자리에서 교체합니다.
 * - 기존 문항 id(q1~q4)는 유지해 응답 데이터와의 호환을 지킵니다.
 *   새 문항은 q5, q6… 처럼 겹치지 않는 새 id를 받습니다.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const QUESTIONS_FILE = path.join(DATA_DIR, 'questions.json');

const LIMITS = {
  minQuestions: 1,
  maxQuestions: 12,
  label: 20,
  title: 120,
  short: 40,
  hint: 240,
  placeholder: 80,
  maxLengthMin: 10,
  maxLengthMax: 200
};

/** 파일이 없을 때 쓰는 기본 4개 문항 */
const DEFAULT_QUESTIONS = [
  {
    id: 'q1',
    index: 0,
    label: '키워드',
    title: '2026년을 새이룸 청년부에서의 기억을 키워드로 남긴다면?',
    short: '2026년, 키워드로 남긴다면',
    hint: '여러 개는 쉼표(,)로 구분해 주세요. 쉼표 없이 띄어 쓴 말은 한 덩어리로 모여요.',
    placeholder: '예: 감사, 겨울 수련회, 기도',
    maxLength: 100,
    keywordsOnly: true
  },
  {
    id: 'q2',
    index: 1,
    label: '기억',
    title: '2026년 새이룸 청년부에서 기억에 남는 것은?',
    short: '가장 기억에 남는 것',
    hint: '기억에 남는 사람·장면·사건을 적어 주세요. 여러 개는 쉼표(,)로 구분하고, 띄어 쓴 말은 한 덩어리로 모여요.',
    placeholder: '예: 여름 수련회, 새벽 기도회, 체육대회',
    maxLength: 100,
    keywordsOnly: false
  },
  {
    id: 'q3',
    index: 2,
    label: '아쉬움',
    title: '2026년 새이룸 청년부에서 활동하며 아쉬웠던 것은?',
    short: '아쉬웠던 것',
    hint: '아쉬웠던 점을 적어 주세요. 여러 개는 쉼표(,)로 구분하고, 띄어 쓴 말은 한 덩어리로 모여요.',
    placeholder: '예: 기도 시간 부족, 친교 부족',
    maxLength: 100,
    keywordsOnly: false
  },
  {
    id: 'q4',
    index: 3,
    label: '소망',
    title: '2027년 새이룸 청년부는 ~하면 좋겠어요!',
    short: '2027년, 이랬으면',
    hint: '바라는 것을 적어 주세요. 여러 개는 쉼표(,)로 구분하고, 띄어 쓴 말은 한 덩어리로 모여요.',
    placeholder: '예: 수련회 두 번, 기도 모임, 체육대회',
    maxLength: 100,
    keywordsOnly: false
  }
];

/** 다른 모듈이 참조하는 살아 있는 배열 (제자리에서 내용 교체) */
const QUESTIONS = [];

let nextNumber = 1; // 다음에 발급할 qN 번호
let byId = new Map();
let writeQueue = Promise.resolve();

/* ---------------------------------------------------------------- helpers */

function cloneDefaults() {
  return DEFAULT_QUESTIONS.map((q) => ({ ...q }));
}

function cleanText(value, max) {
  const text = String(value == null ? '' : value)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return max ? text.slice(0, max) : text;
}

function normalizeMaxLength(value, fallback = 100) {
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(LIMITS.maxLengthMax, Math.max(LIMITS.maxLengthMin, n));
}

function buildById() {
  byId = new Map(QUESTIONS.map((q) => [q.id, q]));
}

function rebuildIndexes() {
  QUESTIONS.forEach((q, i) => {
    q.index = i;
  });
}

function invalid(message) {
  const err = new Error(message);
  err.status = 400;
  err.code = 'invalid_questions';
  return err;
}

/** 저장 파일에서 읽은 문항 하나를 안전하게 다듬습니다. (잘못된 항목은 null) */
function sanitizeStored(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanText(raw.title, LIMITS.title);
  if (!title) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 24) : '';
  return {
    id: /^[A-Za-z0-9_-]{1,24}$/.test(id) ? id : '',
    index,
    label: cleanText(raw.label, LIMITS.label),
    title,
    short: cleanText(raw.short, LIMITS.short) || Array.from(title).slice(0, LIMITS.short).join(''),
    hint: cleanText(raw.hint, LIMITS.hint),
    placeholder: cleanText(raw.placeholder, LIMITS.placeholder),
    maxLength: normalizeMaxLength(raw.maxLength),
    keywordsOnly: raw.keywordsOnly === true
  };
}

/** API 로 들어온 문항 하나를 검증·정규화합니다. (문제가 있으면 400 오류) */
function validateInput(raw, index) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalid(`${index + 1}번째 문항 정보가 올바르지 않습니다.`);
  }
  const title = cleanText(raw.title);
  if (!title) throw invalid(`${index + 1}번째 문항의 질문 문구를 입력해 주세요.`);
  if (title.length > LIMITS.title) {
    throw invalid(`${index + 1}번째 문항의 질문 문구는 ${LIMITS.title}자까지 입력할 수 있습니다.`);
  }

  const label = cleanText(raw.label);
  if (label.length > LIMITS.label) {
    throw invalid(`${index + 1}번째 문항의 짧은 이름은 ${LIMITS.label}자까지 입력할 수 있습니다.`);
  }

  const short = cleanText(raw.short);
  if (short.length > LIMITS.short) {
    throw invalid(`${index + 1}번째 문항의 짧은 제목은 ${LIMITS.short}자까지 입력할 수 있습니다.`);
  }

  const hint = cleanText(raw.hint);
  if (hint.length > LIMITS.hint) {
    throw invalid(`${index + 1}번째 문항의 안내 문구는 ${LIMITS.hint}자까지 입력할 수 있습니다.`);
  }

  const placeholder = cleanText(raw.placeholder);
  if (placeholder.length > LIMITS.placeholder) {
    throw invalid(`${index + 1}번째 문항의 입력 예시는 ${LIMITS.placeholder}자까지 입력할 수 있습니다.`);
  }

  let maxLength = 100;
  if (raw.maxLength !== undefined && raw.maxLength !== null && raw.maxLength !== '') {
    const n = Number(raw.maxLength);
    if (!Number.isInteger(n) || n < LIMITS.maxLengthMin || n > LIMITS.maxLengthMax) {
      throw invalid(
        `${index + 1}번째 문항의 글자 수 제한은 ${LIMITS.maxLengthMin}~${LIMITS.maxLengthMax} 사이의 숫자로 입력해 주세요.`
      );
    }
    maxLength = n;
  }

  return {
    label,
    title,
    short: short || Array.from(title).slice(0, LIMITS.short).join(''),
    hint,
    placeholder,
    maxLength,
    keywordsOnly: raw.keywordsOnly === true
  };
}

/* -------------------------------------------------------------- load/save */

function writeSyncDefaults() {
  const file = { version: 1, nextId: nextNumber, questions: QUESTIONS };
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(QUESTIONS_FILE, JSON.stringify(file, null, 2) + '\n', 'utf8');
  } catch (err) {
    console.error('[questions] 기본 문항 파일을 쓰지 못했습니다:', err.message);
  }
}

function setFromDefaults() {
  QUESTIONS.splice(0, QUESTIONS.length, ...cloneDefaults());
  rebuildIndexes();
  buildById();
  nextNumber = 5; // q1~q4 다음 번호
}

function load() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(QUESTIONS_FILE)) {
      setFromDefaults();
      writeSyncDefaults();
      console.log('[questions] 문항 파일이 없어 기본 4개 문항으로 초기화했습니다.');
      return;
    }

    const raw = fs.readFileSync(QUESTIONS_FILE, 'utf8').trim();
    const parsed = raw ? JSON.parse(raw) : null;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.questions)
        ? parsed.questions
        : null;

    const entries = [];
    const seen = new Set();
    for (const item of list || []) {
      const entry = sanitizeStored(item, entries.length);
      if (!entry) continue;
      if (entry.id && seen.has(entry.id)) entry.id = '';
      if (entry.id) seen.add(entry.id);
      entries.push(entry);
    }

    if (!entries.length) throw new Error('유효한 문항이 없습니다.');

    // id가 없거나 비어 있는 항목에는 겹치지 않는 새 id를 발급합니다.
    const storedNext = !Array.isArray(parsed) && parsed ? Number(parsed.nextId) : NaN;
    let maxSuffix = 0;
    for (const entry of entries) {
      const m = /^q(\d+)$/.exec(entry.id);
      if (m) maxSuffix = Math.max(maxSuffix, Number(m[1]));
    }
    let cursor = Math.max(1, maxSuffix + 1, Number.isInteger(storedNext) ? storedNext : 1);
    for (const entry of entries) {
      if (entry.id) continue;
      while (seen.has(`q${cursor}`)) cursor += 1;
      entry.id = `q${cursor}`;
      seen.add(entry.id);
      cursor += 1;
    }
    nextNumber = cursor;

    // 너무 많은 문항이 저장돼 있으면 최대 개수만큼만 유지합니다.
    const limited = entries.slice(0, LIMITS.maxQuestions);
    QUESTIONS.splice(0, QUESTIONS.length, ...limited);
    rebuildIndexes();
    buildById();
    console.log(`[questions] 문항 ${QUESTIONS.length}개 로드`);
  } catch (err) {
    console.error('[questions] 문항 파일을 읽지 못했습니다. 기본 4개 문항으로 시작합니다:', err.message);
    try {
      fs.renameSync(QUESTIONS_FILE, `${QUESTIONS_FILE}.broken-${Date.now()}`);
    } catch (_) {
      /* ignore */
    }
    setFromDefaults();
    writeSyncDefaults();
  }
}

function persist() {
  rebuildIndexes();
  const snapshot = JSON.stringify(
    { version: 1, nextId: nextNumber, questions: QUESTIONS },
    null,
    2
  ) + '\n';
  writeQueue = writeQueue
    .then(async () => {
      await fs.promises.mkdir(DATA_DIR, { recursive: true });
      const tmp = `${QUESTIONS_FILE}.tmp`;
      await fs.promises.writeFile(tmp, snapshot, 'utf8');
      await fs.promises.rename(tmp, QUESTIONS_FILE);
    })
    .catch((err) => {
      console.error('[questions] 저장 실패:', err.message);
    });
  return writeQueue;
}

/* ------------------------------------------------------------------- api */

/**
 * 문항 목록 전체를 교체합니다. (PUT /api/questions)
 * - 기존 문항은 id 로 이어집니다. (id 없이 들어온 항목은 새 문항으로 새 id 발급)
 * - 반환값의 removedIds 로 서버가 해당 문항의 응답을 함께 정리합니다.
 */
function replaceQuestions(input) {
  if (!Array.isArray(input)) throw invalid('문항 목록이 올바르지 않습니다.');
  if (input.length < LIMITS.minQuestions) throw invalid('문항은 최소 1개 이상 있어야 합니다.');
  if (input.length > LIMITS.maxQuestions) {
    throw invalid(`문항은 최대 ${LIMITS.maxQuestions}개까지 만들 수 있습니다.`);
  }

  const oldIds = QUESTIONS.map((q) => q.id);
  const existing = new Set(oldIds);
  const used = new Set();
  const entries = [];

  for (let i = 0; i < input.length; i += 1) {
    const raw = input[i];
    const fields = validateInput(raw, i);
    let id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (id && existing.has(id)) {
      if (used.has(id)) throw invalid(`같은 문항 ID(${id})가 두 번 들어 있습니다.`);
      used.add(id);
    } else {
      id = ''; // 새 문항
    }
    entries.push({ id, ...fields });
  }

  // 새 문항 id 발급 (기존 응답과 겹치지 않도록 단조 증가)
  for (const entry of entries) {
    if (entry.id) continue;
    while (used.has(`q${nextNumber}`) || existing.has(`q${nextNumber}`)) nextNumber += 1;
    entry.id = `q${nextNumber}`;
    used.add(entry.id);
    nextNumber += 1;
  }

  const nextList = entries.map((entry, i) => ({
    id: entry.id,
    index: i,
    label: entry.label,
    title: entry.title,
    short: entry.short,
    hint: entry.hint,
    placeholder: entry.placeholder,
    maxLength: entry.maxLength,
    keywordsOnly: entry.keywordsOnly
  }));

  QUESTIONS.splice(0, QUESTIONS.length, ...nextList);
  rebuildIndexes();
  buildById();

  const newIds = new Set(nextList.map((q) => q.id));
  const removedIds = oldIds.filter((id) => !newIds.has(id));
  const addedIds = nextList.filter((q) => !oldIds.includes(q.id)).map((q) => q.id);

  return { removedIds, addedIds };
}

function getQuestion(id) {
  return byId.get(String(id)) || null;
}

function getQuestionByIndex(index) {
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= QUESTIONS.length) return null;
  return QUESTIONS[i];
}

function publicQuestions() {
  return QUESTIONS.map((q) => ({
    id: q.id,
    index: q.index,
    label: q.label,
    title: q.title,
    short: q.short,
    hint: q.hint,
    placeholder: q.placeholder,
    maxLength: q.maxLength,
    keywordsOnly: q.keywordsOnly
  }));
}

load();

module.exports = {
  QUESTIONS,
  DEFAULT_QUESTIONS,
  QUESTIONS_FILE,
  LIMITS,
  getQuestion,
  getQuestionByIndex,
  publicQuestions,
  replaceQuestions,
  persist
};
