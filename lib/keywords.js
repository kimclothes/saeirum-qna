'use strict';

/**
 * 한국어 키워드 집계 (외부 형태소 분석기 없이 동작하는 가벼운 규칙 기반).
 *
 * 4개 문항 모두 워드클라우드로 띄우기 위한 규칙입니다.
 *
 * 1) 키워드형 문항(q1, keywordsOnly)
 *    - 쉼표(,), 슬래시(/), 가운뎃점(·), 세미콜론, 줄바꿈, # 으로 나눈 덩어리를 키워드로 셉니다.
 *    - 덩어리가 한두 단어짜리 짧은 구절이면("여름 수련회") 그 구절 전체를 하나의 키워드로 보존합니다.
 *    - 세 단어 이상 나열했거나("감사 기도 은혜") 너무 긴 덩어리면 단어별로 나눕니다.
 *    - 마지막 단어에 붙은 조사만 떼어 냅니다("감사를" → "감사").
 *
 * 2) 문장형 문항(q2~q4)
 *    - 공백/문장부호로 토큰을 나누고, 조사 꼬리만 떼고, 서술어로 끝나는 토큰은 버립니다.
 *    - 두 단어짜리 단답("여름 수련회")은 그 구절 자체도 하나의 키워드로 함께 셉니다.
 *    - 한 사람이 같은 답변에서 같은 단어를 두 번 써도 1회로 셉니다.
 *
 * 조사/서술어 목록에 없는 단어는 건드리지 않아 "기도", "은혜", "공동체" 같은 단어가 망가지지 않습니다.
 */

const { getQuestion } = require('./questions');

const MAX_KEYWORD_LENGTH = 24;
const MAX_PHRASE_LENGTH = 18;

const STOPWORDS = new Set([
  '그리고', '그래서', '하지만', '그러나', '또', '또한', '특히', '정말', '진짜', '너무', '많이',
  '조금', '그냥', '그저', '좀', '더', '덜', '잘', '제일', '가장', '우리', '저는', '제가', '내가',
  '나는', '너무나', '이번', '올해', '작년', '내년', '때문', '것', '수', '때', '등', '및', '이런',
  '그런', '저런', '어떤', '무엇', '누구', '다들', '모두', '함께', '같이', '계속', '아주', '매우',
  '사람', '친구들', '청년부', '새이룸', '새이룸청년부', '하나', '정도', '생각', '부분', '경우',
  '있는', '없는', '있어요', '없어요', '합니다', '했습니다', '입니다', '이에요', '예요', '같아요',
  '같습니다', '좋겠어요', '좋겠습니다', '좋을', '바랍니다', '바래요', '그게', '이게', '저게',
  '때문에', '그때', '요즘', '지금', '다시', '먼저', '서로',
  '기억', '아쉬움', '아쉬운', '바람', '바라는', '원하는'
]);

// 키워드 덩어리를 나누는 구분자
const HARD_SPLIT_RE = /[,，、·・\/|;:\n\r\t#]+/;
// 문장을 토큰으로 나누는 구분자(한글·영문·숫자만 남김)
const TOKEN_SPLIT_RE = /[^0-9A-Za-z가-힣]+/u;

// 조사(단어 뒤에 붙는 것) — 떼어 낸 뒤 2글자 이상 남을 때만 적용
const PARTICLES = [
  '에서', '에게', '께서', '으로', '이라고', '라는', '이라는', '부터', '까지', '처럼', '보다',
  '마다', '밖에', '이나', '이랑', '랑', '와', '과', '은', '는', '이', '가', '을', '를', '의',
  '에', '도', '만', '로', '께', '나'
].sort((a, b) => b.length - a.length);

// 서술어/문장 꼬리로 끝나는 토큰은 키워드로 쓰지 않음
const VERB_END_RE =
  /(해요|했어요|했습니다|합니다|입니다|이에요|예요|어요|아요|네요|지요|죠|했다|한다|하다|하고|해서|하면|하며|했던|았던|었던|해주세요|주세요|싶어요|싶습니다|같아요|같습니다|좋겠|바랍니다|드려요|드립니다|였어요|이었어요|갔으면|왔으면|으면|려면|려고|지만|는데|어서|아서|으니|니까|면서)$/;

// 관형형("기도할 시간")으로 끝나는 토큰은 마지막 글자를 떼어 냄
const MODIFIER_END_RE = /(할|될|갈|올|볼|줄|실|릴|킬|날)$/;

function cleanText(value) {
  return String(value == null ? '' : value)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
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

/** 문장 토큰 하나를 키워드 후보로 다듬습니다. */
function normalizeToken(raw) {
  let token = String(raw == null ? '' : raw)
    .toLowerCase()
    .replace(/^[^0-9a-z가-힣]+|[^0-9a-z가-힣]+$/gu, '');
  if (!token) return null;
  if (STOPWORDS.has(token)) return null;
  if (VERB_END_RE.test(token)) return null;

  if (token.length >= 3 && MODIFIER_END_RE.test(token)) {
    const cut = token.slice(0, -1);
    if (cut.length >= 2 && !STOPWORDS.has(cut)) token = cut;
  }

  const stem = stripParticles(token);
  const result = stem.length >= 2 ? stem : token;
  if (result.length < 2) return null;
  if (STOPWORDS.has(result)) return null;
  if (/^[0-9]+$/.test(result)) return null;
  return result;
}

/** 키워드형 답변의 덩어리 하나를 다듬습니다(앞의 #, 끝의 문장부호 제거). */
function tidyKeyword(raw) {
  const keyword = String(raw == null ? '' : raw)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^[#\s"'`“”‘’([{<]+/u, '')
    .replace(/[.!?~…,，、·:;'"`“”‘’)\]}>]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!keyword) return null;
  if (!/[0-9A-Za-z가-힣]/.test(keyword)) return null; // 이모지·기호만 있는 덩어리 제외
  if (/^#[0-9]+$/.test(keyword)) return null;
  return keyword;
}

function pushUnique(out, seen, value) {
  const keyword = tidyKeyword(value);
  if (!keyword) return;
  const key = keyword.toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  out.push(keyword);
}

function addWords(out, seen, chunk) {
  for (const word of chunk.split(' ')) {
    const cleaned = tidyKeyword(word);
    if (!cleaned) continue;
    const stem = cleaned.length > 2 ? stripParticles(cleaned) : cleaned;
    pushUnique(out, seen, stem.length >= 1 ? stem : cleaned);
  }
}

/**
 * 키워드형 문항(1번) 응답에서 키워드 목록을 뽑습니다.
 * "감사, 겨울 수련회" → ["감사", "겨울 수련회"]
 * "감사 기도 은혜"    → ["감사", "기도", "은혜"]
 */
function keywordsFromAnswer(text) {
  const out = [];
  const seen = new Set();

  for (const rawChunk of cleanText(text).split(HARD_SPLIT_RE)) {
    const chunk = rawChunk.replace(/\s+/g, ' ').trim();
    if (!chunk) continue;

    const words = chunk.split(' ').map((w) => tidyKeyword(w)).filter(Boolean);
    if (!words.length) continue;

    const phrase = words.join(' ');
    if (words.length <= 2 && phrase.length <= MAX_KEYWORD_LENGTH) {
      // "여름 수련회"처럼 짧게 쓴 덩어리는 구절 전체를 한 키워드로 보존합니다.
      const last = words[words.length - 1];
      const stem = stripParticles(last);
      const finalWords = stem !== last && stem.length >= 2
        ? [...words.slice(0, -1), stem]
        : words;
      pushUnique(out, seen, finalWords.join(' '));
      continue;
    }

    // 낱말 3개 이상을 띄어쓰기로만 나열했거나("감사 기도 은혜") 너무 긴 덩어리는 낱말별로 셉니다.
    addWords(out, seen, phrase);
  }

  return out;
}

/** 문장형 문항(2~4번) 응답에서 집계용 토큰을 뽑습니다. */
function tokensFromAnswer(text) {
  const out = [];
  const seen = new Set();
  const words = [];

  for (const raw of cleanText(text).split(TOKEN_SPLIT_RE)) {
    const token = normalizeToken(raw);
    if (!token) continue;
    words.push(token);
    pushUnique(out, seen, token);
  }

  // 단답형("여름 수련회")이면 그 구절 자체도 하나의 키워드로 함께 셉니다.
  if (words.length === 2) {
    const phrase = `${words[0]} ${words[1]}`;
    if (phrase.length <= MAX_PHRASE_LENGTH) pushUnique(out, seen, phrase);
  }

  return out;
}

/** 문항 성격에 맞는 키워드 목록 */
function keywordsForAnswer(question, text) {
  return question && question.keywordsOnly ? keywordsFromAnswer(text) : tokensFromAnswer(text);
}

function isPhrase(keyword) {
  return String(keyword).includes(' ');
}

/**
 * 문항 하나의 키워드 빈도 집계.
 * 한 응답 안에서 같은 단어를 두 번 써도 1회로 셉니다.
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

/** 문항 하나의 키워드 빈도 랭킹. 문장형에서는 한 번만 나온 구절은 뺍니다. */
function topKeywordsForQuestion(responses, questionId, limit = 12) {
  const { question, counts } = countKeywords(responses, questionId);
  const keywordsOnly = !!(question && question.keywordsOnly);

  return [...counts.values()]
    .filter((item) => keywordsOnly || !isPhrase(item.keyword) || item.count >= 2)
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
      if (entry) {
        entry.count += 1;
        if (!question || !question.keywordsOnly) entry.phrasesOnly = entry.phrasesOnly && isPhrase(keyword);
      } else {
        counts.set(key, {
          keyword,
          count: 1,
          phrasesOnly: !question || !question.keywordsOnly
        });
      }
    }
  }

  const ranked = [...counts.values()]
    .filter((item) => !(item.phrasesOnly && isPhrase(item.keyword) && item.count < 2))
    .map(({ keyword, count }) => ({ keyword, count }))
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'ko'));

  const filtered = ranked.filter((k) => k.count >= 2);
  return (filtered.length ? filtered : ranked).slice(0, limit);
}

module.exports = {
  keywordsFromAnswer,
  tokensFromAnswer,
  keywordsForAnswer,
  topKeywordsForQuestion,
  keywordRankings,
  keywordRanking
};
