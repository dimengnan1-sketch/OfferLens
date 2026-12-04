export const VERSION = '1.0.0';

// 五个评估维度与权重：离线与在线共用同一套口径
export const ANALYSIS_DIMENSIONS = [
  { key: 'skills', name: '技能关键词', weight: 0.3 },
  { key: 'experience', name: '经验相关度', weight: 0.25 },
  { key: 'achievement', name: '成果量化', weight: 0.2 },
  { key: 'project', name: '项目匹配度', weight: 0.15 },
  { key: 'expression', name: '表达结构', weight: 0.1 },
];

export const INTERVIEW_DIMENSIONS = [
  { key: 'star', name: '结构化表达' },
  { key: 'relevance', name: '岗位相关性' },
  { key: 'depth', name: '回答深度' },
  { key: 'clarity', name: '表达清晰度' },
];

export const STAGES = ['一面', '二面', 'HR面'];
export const QUESTION_TYPES = ['项目深挖', '岗位专业', '行为面', '动机匹配', '压力测试'];

export function levelOf(score) {
  if (score >= 80) return '高匹配';
  if (score >= 60) return '中匹配';
  return '低匹配';
}
