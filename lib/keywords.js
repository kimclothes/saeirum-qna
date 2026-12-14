'use strict';

/**
 * 한국어 키워드 집계 — "쉼표로 직접 나눈 것만 키워드" 규칙.
 *
 * 4개 문항(1~4번) 모두 같은 규칙을 씁니다.
 *
 * 1) 나누는 기준은 오직 명시적 구분자입니다.
 *    - 쉼표(, ， 、), 줄바꿈, 슬래시(/), 세미콜론(;), 가운뎃점(·), 파이프(|), # 
 *    - 띄어쓰기(스페이스)로는 절대 나누지 않습니다.
 *      "여름 수련회"      → ["여름 수련회"]        (1개)
 *      "함께한 여름 수련회" → ["함께한 여름 수련회"]  (1개)
 *      "감사 기도 은혜"    → ["감사 기도 은혜"]     (1개, 쉼표가 없으므로)
 *      "여름 수련회, 임원단 엠티" → ["여름 수련회", "임원단 엠티"] (2개)
 *
 * 2) 덩어리 하나를 다듬는 방법
 *    - 앞뒤 공백을 지우고 내부의 연속 공백은 1칸으로 정리합니다.
 *    - 앞의 #, 따옴표, 괄호와 끝의 문장부호만 걷어 냅니다.
 *    - 마지막 낱말에 붙은 가벼운 조사만 떼어 냅니다("여름 수련회를" → "여름 수련회").
 *    - 내부 띄어쓰기와 낱말은 그대로 둡니다.
 *
 * 3) 집계
 *    - 한 사람이 같은 답변에서 같은 키워드를 두 번 써도 1회로 셉니다.
 *    - 4개 문항 모두 문항별·전체 키워드 랭킹을 만듭니다.
 */

const { getQuestion } = require('./questions');

/** 키워드를 나누는 명시적 구분자 — 공백(스페이스)은 포함하지 않습니다. */
const SEPARATOR_RE = /[,，、·・\/|;:#\n\r\t]+/u;

// 조사(낱말 뒤에 붙는 것) — 떼어 낸 뒤 2글자 이상 남을 때만 적용
const PARTICLES = [
  '에서', '에게', '께서', '으로', '이라고', '라는', '이라는', '부터', '까지', '처럼', '보다',
  '마다', '밖에', '이나', '이랑', '랑', '와', '과', '은', '는', '이', '가', '을', '를', '의',
  '에', '도', '만', '로', '께', '나'
].sort((a, b) => b.length - a.length);

/** 보이지 않는 문자를 지우고 내부 공백을 1칸으로 정리합니다. */
function normalizeSpaces(value) {
  return String(value == null ? '' : value)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 덩어리 앞뒤의 #, 따옴표, 괄호, 문장부호를 걷어 냅니다. */
function stripEdges(text) {
  return String(text)
    .replace(/^[#\s"'`“”‘’([{<]+/u, '')
    .replace(/[.!?~…,，、·:;'"`“”‘’)\]}>\]]+$/u, '')
    .trim();
}

function stripParticles(token) {
  let out = token;
  for (const p of PARTICLES) {
    if (out.length - p.length >= 2 && out.endsWith(p)) {
      out = out.slice(0, out.length - p.length);
      break;
    }
  }
  return out;
}

/**
 * 구분자로 나눈 덩어리 하나를 키워드로 다듬습니다.
 * 내부 띄어쓰기는 손대지 않습니다.
 */
function tidyKeyword(raw) {
  let keyword = stripEdges(normalizeSpaces(raw));
  if (!keyword) return null;
  if (!/[0-9A-Za-z가-힣]/.test(keyword)) return null; // 이모지·기호만 있는 덩어리 제외
  if (/^[#0-9]+$/.test(keyword)) return null;

  const words = keyword.split(' ');
  const last = words[words.length - 1];
  const stem = stripParticles(last);
  if (stem !== last && stem.length >= 2) {
    words[words.length - 1] = stem;
    keyword = words.join(' ');
  }

  if (!/[0-9A-Za-z가-힣]/.test(keyword)) return null;
  return keyword;
}

/**
 * 답변 하나에서 키워드 목록을 뽑습니다.
 * "감사, 겨울 수련회" → ["감사", "겨울 수련회"]
 * "여름 수련회"        → ["여름 수련회"]
 * "감사 기도 은혜"     → ["감사 기도 은혜"]
 */
function keywordsFromAnswer(text) {
  const out = [];
  const seen = new Set();
  const source = String(text == null ? '' : text)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n');

  for (const rawChunk of source.split(SEPARATOR_RE)) {
    const keyword = tidyKeyword(rawChunk);
    if (!keyword) continue;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(keyword);
  }

  return out;
}

/** 문장형 문항도 같은 규칙을 씁니다(호환용 이름). */
function tokensFromAnswer(text) {
  return keywordsFromAnswer(text);
}

/** 문항 성격과 관계없이 4개 문항 모두 같은 규칙을 사용합니다. */
function keywordsForAnswer(question, text) {
  return keywordsFromAnswer(text);
}

function isPhrase(keyword) {
  return String(keyword).includes(' ');
}

/**
 * 문항 하나의 키워드 빈도 집계.
 * 한 응답 안에서 같은 키워드를 두 번 써도 1회로 셉니다.
 */
function countKeywords(responses, questionId) {
  const question = getQuestion(questionId);
  const counts = new Map();
  for (const r of responses) {
    if (r.questionId !== questionId) continue;
    const seen = new Set();
    for (const keyword of keywordsForAnswer(question, r.text)) {
      const key = keyword.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { keyword, count: 1 });
    }
  }
  return { question, counts };
}

/** 문항 하나의 키워드 빈도 랭킹. 쉼표 없이 쓴 짧은 답도 그대로 한 키워드로 남습니다. */
function topKeywordsForQuestion(responses, questionId, limit = 12) {
  const { counts } = countKeywords(responses, questionId);

  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'ko'))
    .slice(0, limit);
}

/** 4개 문항(또는 주어진 문항들)의 키워드 랭킹을 한 번에 만듭니다. */
function keywordRankings(responses, questionIds, limit = 40) {
  const out = {};
  for (const id of questionIds || []) out[id] = topKeywordsForQuestion(responses, id, limit);
  return out;
}

/** 전체 응답 기준 키워드 랭킹 (문항 구분 없이 합산) */
function keywordRanking(responses, limit = 20) {
  const counts = new Map();
  for (const r of responses) {
    const question = getQuestion(r.questionId);
    const seen = new Set();
    for (const keyword of keywordsForAnswer(question, r.text)) {
      const key = keyword.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { keyword, count: 1 });
    }
  }

  const ranked = [...counts.values()]
    .map(({ keyword, count }) => ({ keyword, count }))
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'ko'));

  // 여러 사람이 쓴 키워드를 먼저 보여 주되, 한 번씩만 나온 답뿐이면 그것도 그대로 보여 줍니다.
  const repeated = ranked.filter((k) => k.count >= 2);
  return (repeated.length ? repeated : ranked).slice(0, limit);
}

module.exports = {
  SEPARATOR_RE,
  keywordsFromAnswer,
  tokensFromAnswer,
  keywordsForAnswer,
  isPhrase,
  topKeywordsForQuestion,
  keywordRankings,
  keywordRanking
};
