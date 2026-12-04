// 离线引擎冒烟测试：不依赖网络和 API Key。
// 运行：node scripts/smoke.mjs

import {
  analyzeOffline,
  generateQuestionsOffline,
  evaluateAnswerOffline,
  buildReportOffline,
} from '../src/offline.js';

const jd = `岗位名称：AI 产品实习生
岗位职责：
1. 负责 AI 助手产品的需求分析、竞品分析与产品方案设计，输出 PRD 和原型；
2. 与算法、研发、设计跨部门协作，推动功能从 0 到 1 上线；
3. 设计数据埋点与指标体系，通过 A/B 测试验证功能效果，持续迭代；
4. 跟进用户反馈，完成用户访谈与场景分析。

任职要求：
1. 本科及以上学历，2026 届优先；
2. 熟悉大模型、Prompt 工程与 RAG 等 AI 产品形态，能从用户场景出发设计功能；
3. 熟练使用 Axure 或 Figma，能独立完成原型设计；
4. 具备数据分析能力，熟练使用 SQL，有 A/B 测试经验优先；
5. 有较强的沟通能力与跨部门协作能力，能推动项目落地。`;

const resume = `教育背景
某 211 大学 信息管理与信息系统 本科 2022.09 - 2026.06
GPA 3.7/4.0，专业前 10%

实习经历
某互联网公司 产品实习生 2025.06 - 2025.09
- 负责竞品分析，参与用户访谈和需求梳理
- 撰写 PRD 文档，配合研发完成功能上线
- 跟进用户反馈，协助优化产品体验

项目经历
校园二手交易小程序 产品负责人 2024.09 - 2025.01
- 负责需求调研和原型设计，使用 Axure 输出 20 页原型
- 参与项目管理，推动小程序上线，累计用户 2000+
- 使用 Coze 搭建智能客服 Demo，熟悉 Prompt 编写

专业技能
Axure、Figma、SQL、Python、Prompt、大模型`;

const analysis = analyzeOffline({ jd, resume, role: 'AI 产品实习生' });
console.log('[analyze] score=%d level=%s dims=%d missing=%d rewrites=%d risks=%d',
  analysis.overall, analysis.level, analysis.dimensions.length,
  analysis.missingKeywords.length, analysis.rewrites.length, analysis.risks.length);
console.log('  dimensions:', analysis.dimensions.map((d) => `${d.name}:${d.score}`).join(' | '));
console.log('  missing:', analysis.missingKeywords.map((m) => `${m.keyword}(${m.importance})`).join(', '));

const { questions } = generateQuestionsOffline({
  jd, resume, role: 'AI 产品实习生', stage: '一面', count: 6,
});
console.log('[questions]', questions.length, questions.map((q) => q.type).join(' / '));

const turn = evaluateAnswerOffline({
  question: questions[0].question,
  answer: '这个项目当时是校园二手交易小程序，我负责需求调研和原型设计，首先访谈了 20 位同学，然后输出 20 页原型，推动项目上线，最终累计用户 2000+，复购率提升了 15%。',
  jd,
});
console.log('[turn] score=%d verdict=%s dims=%o', turn.score, turn.verdict, turn.dimensions);

const report = buildReportOffline({
  jd,
  resume,
  transcript: [{ question: questions[0].question, answer: '我负责了项目。', feedback: turn }],
});
console.log('[report] score=%d level=%s dims=%d reviews=%d',
  report.overallScore, report.level, report.dimensions.length, report.answerReviews.length);

const checks = [
  [analysis.overall >= 0 && analysis.overall <= 100, 'overall 范围'],
  [analysis.dimensions.length === 5, '五个维度'],
  [analysis.missingKeywords.length > 0, '识别缺失关键词'],
  [questions.length === 6, '题目数量'],
  [turn.score >= 0 && turn.score <= 100, '评分范围'],
  [report.answerReviews.length === 1, '报告逐题回顾'],
];
let failed = 0;
for (const [ok, label] of checks) {
  if (!ok) {
    failed += 1;
    console.error('FAIL:', label);
  }
}
if (failed) process.exit(1);
console.log('\nAll offline smoke checks passed.');
