// 查看内置示例在离线引擎下的得分，便于校准演示效果。
// 运行：node scripts/score-samples.mjs

import { readFile } from 'node:fs/promises';
import { analyzeOffline } from '../src/offline.js';

const samples = JSON.parse(await readFile(new URL('../public/samples.json', import.meta.url), 'utf8'));
for (const sample of samples) {
  const result = analyzeOffline({ jd: sample.jd, resume: sample.resume, role: sample.role });
  console.log(`\n=== ${sample.label} ===`);
  console.log(`总分 ${result.overall}（${result.level}）`);
  console.log(result.dimensions.map((d) => `${d.name}:${d.score}`).join(' | '));
  console.log('缺失：', result.missingKeywords.map((m) => `${m.keyword}(${m.importance})`).join('、') || '无');
  console.log('改写：', result.rewrites.length, '风险：', result.risks.length);
}
