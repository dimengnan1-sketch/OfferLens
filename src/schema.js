// 模型返回的 JSON 不可信：这里统一做结构校验、类型收敛与默认值兜底，
// 保证前端永远拿到稳定的数据结构。

import { ANALYSIS_DIMENSIONS, INTERVIEW_DIMENSIONS, QUESTION_TYPES, levelOf } from './constants.js';

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function score(value, fallback = 60) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function text(value, max = 200, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const s = value.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : fallback;
}

function list(value, max = 8) {
  return Array.isArray(value) ? value.slice(0, max) : [];
}

function stringList(value, max = 8, itemMax = 160) {
  return list(value, max)
    .map((item) => {
      if (typeof item === 'string') return text(item, itemMax);
      if (isObject(item)) return text(item.text || item.content || item.value || '', itemMax);
      return '';
    })
    .filter(Boolean);
}

export function normalizeAnalysis(raw) {
  if (!isObject(raw)) throw new Error('模型返回结构异常');

  const rawDimensions = list(raw.dimensions, 10);
  const dimensions = ANALYSIS_DIMENSIONS.map((def) => {
    const found =
      rawDimensions.find((d) => isObject(d) && (d.key === def.key || d.name === def.name)) || {};
    return {
      key: def.key,
      name: def.name,
      weight: def.weight,
      score: score(found.score, 60),
      comment: text(found.comment, 90, ''),
    };
  });

  const weighted = Math.round(dimensions.reduce((sum, d) => sum + d.score * d.weight, 0));
  const overall = score(raw.overall, weighted);
  const level = ['高匹配', '中匹配', '低匹配'].includes(raw.level) ? raw.level : levelOf(overall);

  const matchedKeywords = list(raw.matchedKeywords, 15)
    .map((item) => (typeof item === 'string' ? text(item, 40) : text(item?.keyword || item?.name || '', 40)))
    .filter(Boolean);

  const missingKeywords = list(raw.missingKeywords, 12)
    .map((item) => {
      if (typeof item === 'string') {
        return { keyword: text(item, 40), importance: '中', suggestion: '' };
      }
      if (!isObject(item)) return null;
      const keyword = text(item.keyword || item.name || '', 40);
      if (!keyword) return null;
      return {
        keyword,
        importance: ['高', '中', '低'].includes(item.importance) ? item.importance : '中',
        suggestion: text(item.suggestion, 90, ''),
      };
    })
    .filter(Boolean);

  const rewrites = list(raw.rewrites, 8)
    .map((item) => {
      if (!isObject(item)) return null;
      const original = text(item.original, 240);
      const improved = text(item.improved, 320);
      if (!original || !improved) return null;
      return {
        original,
        improved,
        reason: text(item.reason, 120, ''),
        priority: ['P0', 'P1', 'P2'].includes(item.priority) ? item.priority : 'P1',
      };
    })
    .filter(Boolean);

  const risks = list(raw.risks, 8)
    .map((item) => {
      if (!isObject(item)) return null;
      const claim = text(item.claim, 240);
      const question = text(item.question, 160);
      if (!claim || !question) return null;
      return { claim, why: text(item.why, 160, ''), question };
    })
    .filter(Boolean);

  return {
    overall,
    level,
    summary: text(raw.summary, 220, '已完成分析。'),
    dimensions,
    matchedKeywords,
    missingKeywords,
    rewrites,
    risks,
    actions: stringList(raw.actions, 8, 180),
  };
}

export function normalizeQuestions(raw) {
  const source = Array.isArray(raw) ? raw : isObject(raw) ? raw.questions : null;
  if (!Array.isArray(source)) throw new Error('模型未返回题目列表');

  const questions = source
    .map((item, index) => {
      if (!isObject(item)) return null;
      const question = text(item.question, 260);
      if (!question) return null;
      const difficulty = Number(item.difficulty);
      return {
        id: text(item.id, 20, `q${index + 1}`) || `q${index + 1}`,
        type: QUESTION_TYPES.includes(item.type) ? item.type : '项目深挖',
        question,
        intent: text(item.intent, 80, ''),
        difficulty: Number.isFinite(difficulty) ? Math.min(3, Math.max(1, Math.round(difficulty))) : 2,
      };
    })
    .filter(Boolean)
    .slice(0, 10);

  if (!questions.length) throw new Error('模型未返回有效题目');
  return { questions };
}

export function normalizeTurn(raw) {
  if (!isObject(raw)) throw new Error('模型返回结构异常');

  const rawDims = isObject(raw.dimensions) ? raw.dimensions : {};
  const dimensions = {};
  for (const dim of INTERVIEW_DIMENSIONS) {
    dimensions[dim.key] = score(rawDims[dim.key] ?? raw[dim.key], 60);
  }

  const computed = Math.round(
    dimensions.star * 0.3 + dimensions.relevance * 0.25 + dimensions.depth * 0.3 + dimensions.clarity * 0.15,
  );
  const finalScore = score(raw.score, computed);
  const verdict = ['优秀', '合格', '需改进'].includes(raw.verdict)
    ? raw.verdict
    : finalScore >= 85
      ? '优秀'
      : finalScore >= 70
        ? '合格'
        : '需改进';

  return {
    score: finalScore,
    verdict,
    dimensions,
    strengths: stringList(raw.strengths, 4),
    gaps: stringList(raw.gaps, 4),
    improvedAnswer: text(raw.improvedAnswer, 900, ''),
    followUp: text(raw.followUp, 220, '能再具体讲讲你在其中的个人贡献吗？'),
    tip: text(raw.tip, 180, ''),
  };
}

export function normalizeReport(raw) {
  if (!isObject(raw)) throw new Error('模型返回结构异常');

  const answerReviews = list(raw.answerReviews, 12)
    .map((item) => {
      if (!isObject(item)) return null;
      const question = text(item.question, 120);
      if (!question) return null;
      return {
        question,
        score: score(item.score, 60),
        summary: text(item.summary, 120, ''),
      };
    })
    .filter(Boolean);

  const average = answerReviews.length
    ? Math.round(answerReviews.reduce((sum, item) => sum + item.score, 0) / answerReviews.length)
    : 60;
  const overallScore = score(raw.overallScore ?? raw.overall, average);

  const rawDims = list(raw.dimensions, 8);
  const dimensions = INTERVIEW_DIMENSIONS.map((def) => {
    const found = rawDims.find((d) => isObject(d) && (d.key === def.key || d.name === def.name)) || {};
    return {
      name: def.name,
      score: score(found.score, 60),
      comment: text(found.comment, 100, ''),
    };
  });

  const level = text(raw.level, 20, overallScore >= 85 ? '表现优秀' : overallScore >= 70 ? '基本合格' : '需要重点提升');

  return {
    overallScore,
    level,
    dimensions,
    highlights: stringList(raw.highlights, 5),
    risks: stringList(raw.risks, 5),
    answerReviews,
    likelyFollowups: stringList(raw.likelyFollowups, 6),
    nextSteps: stringList(raw.nextSteps, 6),
    summary: text(raw.summary, 240, ''),
  };
}
