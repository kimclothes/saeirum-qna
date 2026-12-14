'use strict';

/**
 * 고정 4개 문항. app 전체에서 이 파일 하나만 고치면 문항이 바뀝니다.
 * maxLength 는 서버·클라이언트 공통 글자 수 제한(유니코드 코드포인트 기준)입니다.
 */
const QUESTIONS = [
  {
    id: 'q1',
    index: 0,
    label: '키워드',
    title: '2026년을 새이룸 청년부에서의 기억을 키워드로 남긴다면?',
    short: '2026년, 키워드로 남긴다면',
    hint: '단어나 짧은 구절로 적어 주세요. 쉼표로 여러 개도 좋아요.',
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
    hint: '장면, 사람, 사건 무엇이든 좋아요.',
    placeholder: '예: 여름 수련회 밤 기도회가 가장 기억에 남아요',
    maxLength: 100,
    keywordsOnly: false
  },
  {
    id: 'q3',
    index: 2,
    label: '아쉬움',
    title: '2026년 새이룸 청년부에서 활동하며 아쉬웠던 것은?',
    short: '아쉬웠던 것',
    hint: '솔직하게 적어 주세요. 더 나은 2027년을 위해 모읍니다.',
    placeholder: '예: 함께 기도할 시간이 부족했어요',
    maxLength: 100,
    keywordsOnly: false
  },
  {
    id: 'q4',
    index: 3,
    label: '소망',
    title: '2027년 새이룸 청년부는 ~하면 좋겠어요!',
    short: '2027년, 이랬으면',
    hint: '바라는 것을 자유롭게 적어 주세요.',
    placeholder: '예: 수련회를 두 번 갔으면 좋겠어요!',
    maxLength: 100,
    keywordsOnly: false
  }
];

const byId = new Map(QUESTIONS.map((q) => [q.id, q]));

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

module.exports = { QUESTIONS, getQuestion, getQuestionByIndex, publicQuestions };
