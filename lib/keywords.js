'use strict';

/**
 * 한국어 키워드 집계 (외부 형태소 분석기 없이 동작하는 가벼운 규칙 기반).
 *
 * - 1번 문항은 "키워드" 문항이므로 쉼표·가운뎃점·줄바꿈으로 나눈 덩어리를 그대로 키워드로 셉니다.
 * - 2~4번 문항은 문장이므로 공백/문장부호로 토큰을 나눈 뒤
 *   조사 꼬리만 떼고, 서술어로 끝나는 토큰은 버립니다(억지로 어간을 만들지 않음).
 * - 조사/서술어 목록에 없는 단어는 건드리지 않아 "기도", "은혜" 같은 단어가 망가지지 않습니다.
 */

const STOPWORDS = new Set([
  '그리고', '그래서', '하지만', '그러나', '또', '또한', '특히', '정말', '진짜', '너무', '많이',
  '조금', '그냥', '그저', '좀', '더', '덜', '잘', '제일', '가장', '우리', '저는', '제가', '내가',
  '나는', '너무나', '이번', '올해', '작년', '내년', '때문', '것', '수', '때', '등', '및', '이런',
  '그런', '저런', '어떤', '무엇', '누구', '다들', '모두', '함께', '같이', '계속', '아주', '매우',
  '사람', '친구들', '청년부', '새이룸', '새이룸청년부', '하나', '정도', '생각', '부분', '경우',
  '있는', '없는', '있어요', '없어요', '합니다', '했습니다', '입니다', '이에요', '예요', '같아요',
  '같습니다', '좋겠어요', '좋겠습니다', '좋을', '바랍니다', '바래요', '그게', '이게', '저게'
]);

const SPLIT_RE = /[,，、·・\/|;:\n\r\t#]+/;
const TOKEN_SPLIT_RE = /[^0-9A-Za-z가-힣]+/u;

// 조사(단어 뒤에 붙는 것) — 떼어 낸 뒤 2글자 이상 남을 때만 적용
const PARTICLES = [
  '에서', '에게', '께서', '으로', '이라고', '라는', '이라는', '부터', '까지', '처럼', '보다',
  '마다', '밖에', '이나', '이랑', '랑', '와', '과', '은', '는', '이', '가', '을', '를', '의',
  '에', '도', '만', '로', '께', '나'
].sort((a, b) => b.length - a.length);

// 서술어/문장 꼬리로 끝나는 토큰은 키워드로 쓰지 않음
const VERB_END_RE =
  /(해요|했어요|했습니다|합니다|입니다|이에요|예요|어요|아요|네요|지요|죠|했다|한다|하다|하고|해서|하면|하며|했던|았던|었던|해주세요|주세요|싶어요|싶습니다|같아요|같습니다|좋겠|바랍니다|입니다|드려요|드립니다|였어요|이었어요)$/;

function cleanText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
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

function normalizeToken(raw) {
  const token = raw.toLowerCase().replace(/^[^0-9a-z가-힣]+|[^0-9a-z가-힣]+$/gu, '');
  if (!token) return null;
  if (STOPWORDS.has(token)) return null;
  if (VERB_END_RE.test(token)) return null;
  const stem = stripParticles(token);
  const result = stem.length >= 2 ? stem : token;
  if (result.length < 2) return null;
  if (STOPWORDS.has(result)) return null;
  if (/^[0-9]+$/.test(result)) return null;
  return result;
}

/**
 * 1번 문항 응답에서 키워드 목록을 뽑습니다.
 * "감사, 겨울 수련회" → ["감사", "겨울 수련회"]
 */
function keywordsFromAnswer(text) {
  const out = [];
  for (const chunk of cleanText(text).split(SPLIT_RE)) {
    const keyword = chunk
      .replace(/^[#\s]+/, '')
      .replace(/[.!?~…"'`]+$/u, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!keyword) continue;
    if (keyword.length > 24) {
      // 너무 긴 덩어리는 단어 단위로 쪼개서 받습니다.
      for (const word of keyword.split(' ')) {
        const k = word.trim();
        if (k.length >= 1 && k.length <= 24) out.push(k);
      }
      continue;
    }
    out.push(keyword);
  }
  return out;
}

/** 2~4번 문항 문장에서 집계용 토큰을 뽑습니다. */
function tokensFromAnswer(text) {
  return cleanText(text)
    .split(TOKEN_SPLIT_RE)
    .map(normalizeToken)
    .filter(Boolean);
}

/** 문항 성격에 맞는 키워드 목록 */
function keywordsForAnswer(question, text) {
  return question && question.keywordsOnly ? keywordsFromAnswer(text) : tokensFromAnswer(text);
}

/** 문항 하나의 키워드 빈도 랭킹 */
function topKeywordsForQuestion(responses, questionId, limit = 12) {
  const counts = new Map();
  for (const r of responses) {
    if (r.questionId !== questionId) continue;
    const keys = questionId === 'q1' ? keywordsFromAnswer(r.text) : tokensFromAnswer(r.text);
    const seen = new Set();
    for (const k of keys) {
      const key = k.toLowerCase();
      if (seen.has(key)) continue; // 한 사람이 같은 단어를 두 번 써도 1회로 셉니다.
      seen.add(key);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([keyword, count]) => ({ keyword, count }))
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'ko'))
    .slice(0, limit);
}

/** 전체 응답 기준 키워드 랭킹 (1번은 키워드로, 2~4번은 토큰으로) */
function keywordRanking(responses, limit = 20) {
  const counts = new Map();
  for (const r of responses) {
    const keys = r.questionId === 'q1' ? keywordsFromAnswer(r.text) : tokensFromAnswer(r.text);
    const seen = new Set();
    for (const k of keys) {
      const key = k.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  const ranked = [...counts.entries()]
    .map(([keyword, count]) => ({ keyword, count }))
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'ko'));

  const filtered = ranked.filter((k) => k.count >= 2);
  return (filtered.length ? filtered : ranked).slice(0, limit);
}

module.exports = {
  keywordsFromAnswer,
  tokensFromAnswer,
  keywordsForAnswer,
  topKeywordsForQuestion,
  keywordRanking
};
