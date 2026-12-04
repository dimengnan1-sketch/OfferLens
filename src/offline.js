// 离线规则引擎：不依赖任何模型或网络，保证无 API Key 时也能完成完整演示。
// 它输出与在线模型完全一致的数据结构，前端不需要区分来源。

import { ANALYSIS_DIMENSIONS, INTERVIEW_DIMENSIONS, levelOf } from './constants.js';
import { SKILLS, WEAK_VERB_MAP, STOPWORDS } from './skills.js';

const QUANT_RE = /(?:\d+(?:\.\d+)?\s*(?:%|％|万|亿|倍|人|位|个|次|天|周|个月|月|年|小时|分钟|元|万元|页|份|条|轮|款|场|篇|k|K|w|W|\+))|(?:(?:提升|增长|降低|下降|节省|缩短|覆盖|触达|转化|留存|达成|排名)[^。；\n]{0,12}\d)/;
const SECTION_DEFS = [
  { key: 'education', re: /教育背景|教育经历|学习经历|学历/ },
  { key: 'experience', re: /实习经历|工作经历|工作经验|职业经历|校园经历/ },
  { key: 'projects', re: /项目经历|项目经验|项目实践|科研经历/ },
  { key: 'skills', re: /专业技能|技能清单|个人技能|技能特长|技术栈|技能/ },
];

function clamp(n, min, max) {
  const v = Number(n);
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, Math.round(v)));
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countOccurrences(text, needle) {
  if (!needle) return 0;
  let count = 0;
  let index = 0;
  while ((index = text.indexOf(needle, index)) !== -1) {
    count += 1;
    index += needle.length;
  }
  return count;
}

function matchAlias(textLower, alias) {
  if (!alias) return 0;
  const a = alias.toLowerCase();
  // 纯 ASCII 别名按词边界匹配，避免 Go 命中 Google
  if (/^[\x20-\x7e]+$/.test(alias)) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(a)}(?![a-z0-9])`, 'g');
    return (textLower.match(re) || []).length;
  }
  return countOccurrences(textLower, a);
}

export function detectSkills(text = '') {
  const lower = String(text).toLowerCase();
  const found = [];
  for (const skill of SKILLS) {
    let count = 0;
    for (const alias of skill.aliases) count += matchAlias(lower, alias);
    if (count > 0) found.push({ ...skill, count });
  }
  return found;
}

function hasAlias(textLower, skill) {
  return skill.aliases.some((alias) => matchAlias(textLower, alias) > 0);
}

function clip(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export function extractFallbackKeywords(jd = '') {
  const lines = jd.split(/[\n。；;]/).filter((l) => l.trim());
  const seeds = lines.filter((l) => /要求|职责|负责|熟悉|掌握|了解|具备|优先|加分|能力|经验/.test(l));
  const source = seeds.length ? seeds : lines;
  const out = new Set();
  for (const line of source) {
    for (let part of line.split(/[，,、；;\/|]/)) {
      part = part
        .replace(/^(?:任职要求|岗位职责|工作职责|职位描述|职位要求)[:：]?/, '')
        .replace(/^(?:熟悉|掌握|了解|具备|精通|有|拥有|良好的|较强的|一定的|优秀的|相关)+/, '')
        .replace(/[（(][^）)]*[）)]/g, '')
        .trim()
        .replace(/[。.!！?？:：]$/, '');
      if (part.length >= 2 && part.length <= 14 && !STOPWORDS.has(part) && /[一-龥A-Za-z]/.test(part)) {
        out.add(part);
      }
    }
  }
  return [...out].slice(0, 12);
}

function importanceFor(jd, skill) {
  let level = '中';
  const lines = jd.split(/\r?\n|。/).filter(Boolean);
  for (const rawLine of lines) {
    const line = rawLine.toLowerCase();
    if (!hasAlias(line, skill)) continue;
    if (/优先|加分|更佳|nice to have|plus/i.test(rawLine)) level = '低';
    if (/必须|要求|熟练|精通|深入|至少|核心|必备|硬性|重点/.test(rawLine)) level = '高';
  }
  if (skill.count >= 2 && level !== '低') level = '高';
  return level;
}

function splitResumeSections(resume = '') {
  const sections = { education: '', experience: '', projects: '', skills: '', other: '' };
  let current = 'other';
  const lines = String(resume).split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      sections[current] += '\n';
      continue;
    }
    const normalized = line.replace(/^[\s\d一二三四五六七八九十.、)）]+/, '').trim();
    let matched = null;
    if (normalized.length <= 24) {
      for (const def of SECTION_DEFS) {
        if (def.re.test(normalized)) {
          matched = def.key;
          break;
        }
      }
    }
    if (matched) {
      current = matched;
      continue;
    }
    sections[current] += `${line}\n`;
  }
  return sections;
}

function looksLikeHeader(line = '') {
  if (!/\d{4}\s*[./年-]\s*\d{1,2}/.test(line)) return false;
  const rest = String(line).replace(/\d{4}\s*[./年-].*$/, '').trim();
  if (/^(负责|参与|主导|完成|设计|搭建|输出|推动|优化|分析|上线|开发|跟进|协作|落地)/.test(rest)) return false;
  return rest.length <= 36 && !/[，,。；;]/.test(rest);
}

function extractBullets(text = '') {
  if (!text) return [];
  const lines = String(text)
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\-•·●○▪◦*–—]+/, '').trim())
    .filter((l) => l.length >= 8 && !looksLikeHeader(l));
  let bullets = lines;
  if (bullets.length < 3) {
    const sentences = String(text)
      .split(/[。；;\n]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 10);
    bullets = [...new Set([...bullets, ...sentences])];
  }
  return [...new Set(bullets)].slice(0, 60);
}

function startsWithWeak(text = '') {
  const t = String(text).replace(/^[\s\-•·●○▪◦*–—\d.、)）]+/, '').trim();
  for (const verb of Object.keys(WEAK_VERB_MAP)) {
    if (t.startsWith(verb)) return verb;
  }
  return '';
}

function detectYears(text = '') {
  const m = String(text).match(/(\d+)\s*(?:-\s*\d+\s*)?年(?:以上)?(?:工作)?经验/);
  return m ? Number(m[1]) : 0;
}

function improveBullet(bullet) {
  let s = clip(bullet, 90).replace(/[。；;.]$/, '');
  const weak = startsWithWeak(s);
  if (weak) {
    const rest = s.slice(weak.length).replace(/^[，,、\s]+/, '');
    s = `${WEAK_VERB_MAP[weak] || '主导'}${rest}`;
  } else if (!/^(主导|推动|设计|搭建|优化|落地|制定|牵头|独立|负责|从0到1|0到1)/.test(s)) {
    s = `主导${s.startsWith('了') ? s.slice(1) : s}`;
  }
  return `${s}（补充真实量化结果：效率提升 X%／覆盖 X 用户／周期缩短 X 天）`;
}

function missingSuggestion(name, importance) {
  if (importance === '高') return `在项目/实习中补充与「${name}」相关的真实经历，写清场景、动作与结果。`;
  if (importance === '中') return `若使用过「${name}」，在经历里补一句具体场景；没有就先做一个小练习项目。`;
  return `作为加分项，可在技能区列出，或用一次课程作业证明。`;
}

function commentFor(key, data) {
  switch (key) {
    case 'skills':
      return data.total
        ? `命中 ${data.matched}/${data.total} 项岗位关键词${data.missingHigh ? `，其中 ${data.missingHigh} 项为高优先级缺口` : ''}。`
        : 'JD 中没有识别到明确技能词，建议人工确认岗位要求。';
    case 'experience':
      return data.hasExperience
        ? `识别到 ${data.bulletCount} 条经历要点，岗位技能覆盖约 ${data.coverage}%。`
        : '未识别到独立的实习/工作经历分区，建议补充。';
    case 'achievement':
      return data.total
        ? `${data.quantified}/${data.total} 条经历包含可量化结果。`
        : '简历中可提取的经历要点较少。';
    case 'project':
      return data.hasProject
        ? `识别到 ${data.bulletCount} 条项目要点，与岗位技能重合 ${data.overlap} 项。`
        : '未识别到项目经历分区。';
    case 'expression':
      return `结构分区 ${data.sections}/4，全文约 ${data.length} 字。`;
    default:
      return '';
  }
}

export function analyzeOffline({ jd, resume, role = '' }) {
  const jdLower = jd.toLowerCase();
  const resumeLower = resume.toLowerCase();
  const sections = splitResumeSections(resume);
  const allBullets = extractBullets(
    [sections.experience, sections.projects, sections.other].filter(Boolean).join('\n') || resume,
  );
  const evidenceText = [sections.experience, sections.projects, sections.other].filter(Boolean).join('\n') || resume;
  const evidenceSkills = detectSkills(evidenceText);
  const projectText = sections.projects || '';
  const projectBullets = extractBullets(projectText);
  const projectSkills = detectSkills(projectText);
  const hasExperience = /实习|工作经历|工作经验|任职|全职/.test(resume);
  const jdSkills = detectSkills(jd);

  let requirements = jdSkills.map((skill) => {
    const importance = importanceFor(jd, skill);
    const multiplier = importance === '高' ? 1.5 : importance === '低' ? 0.6 : 1;
    return {
      id: skill.id,
      name: skill.name,
      importance,
      count: skill.count,
      weight: (1 + Math.min(skill.count - 1, 2) * 0.5) * multiplier,
    };
  });
  let usedFallback = false;
  if (!requirements.length) {
    usedFallback = true;
    requirements = extractFallbackKeywords(jd).map((name, index) => ({
      id: `kw-${index}`,
      name,
      importance: index < 3 ? '高' : '中',
      count: 1,
      weight: index < 3 ? 1.5 : 1,
    }));
  }

  const resumeSkillIds = new Set(detectSkills(resume).map((s) => s.id));
  const isMatched = (req) =>
    usedFallback ? resumeLower.includes(req.name.toLowerCase()) : resumeSkillIds.has(req.id);
  const matchedReqs = requirements.filter(isMatched);
  const missingReqs = requirements
    .filter((r) => !isMatched(r))
    .sort((a, b) => {
      const rank = { 高: 0, 中: 1, 低: 2 };
      return rank[a.importance] - rank[b.importance] || b.weight - a.weight;
    });

  const totalWeight = requirements.reduce((sum, r) => sum + r.weight, 0) || 1;
  const matchedWeight = matchedReqs.reduce((sum, r) => sum + r.weight, 0);
  let skillsScore = requirements.length ? clamp((matchedWeight / totalWeight) * 100, 5, 95) : 60;

  const expMatched = evidenceSkills.filter((s) => requirements.some((r) => r.id === s.id)).length;
  const expCoverage = requirements.length ? Math.min(expMatched / Math.min(requirements.length, 6), 1) : 0.5;
  let experienceScore = 30 + expCoverage * 35 + (Math.min(allBullets.length, 8) / 8) * 20 + (hasExperience ? 10 : 0);
  const jdYears = detectYears(jd);
  if (jdYears >= 2) experienceScore -= Math.min(jdYears * 4, 20);
  experienceScore = clamp(experienceScore, 25, 95);

  const quantified = allBullets.filter((b) => QUANT_RE.test(b));
  const quantRatio = allBullets.length ? quantified.length / allBullets.length : 0;
  const weakCount = allBullets.filter((b) => startsWithWeak(b)).length;
  let achievementScore =
    35 + quantRatio * 50 + Math.min(quantified.length, 6) * 2 - Math.min(weakCount, 4) * 1.5;
  achievementScore = clamp(achievementScore, 20, 95);

  const projectOverlap = projectSkills.filter((s) => requirements.some((r) => r.id === s.id)).length;
  let projectScore =
    35 +
    (projectText ? 15 : 0) +
    (Math.min(projectBullets.length, 6) / 6) * 20 +
    Math.min(projectOverlap / Math.min(requirements.length || 1, 6), 1) * 25;
  projectScore = clamp(projectScore, 25, 95);

  const sectionCount = SECTION_DEFS.filter((def) => (sections[def.key] || '').trim().length > 10).length;
  const lengthFit =
    resume.length < 400 ? 8 : resume.length < 700 ? 14 : resume.length <= 2500 ? 20 : resume.length <= 4000 ? 14 : 8;
  const avgBulletLength = allBullets.length
    ? allBullets.reduce((sum, b) => sum + b.length, 0) / allBullets.length
    : 0;
  const bulletFit = avgBulletLength >= 18 && avgBulletLength <= 80 ? 10 : avgBulletLength > 0 ? 5 : 0;
  let expressionScore = 40 + sectionCount * 5 + lengthFit + bulletFit - Math.min(weakCount, 5) * 2;
  expressionScore = clamp(expressionScore, 30, 95);

  const scores = {
    skills: skillsScore,
    experience: experienceScore,
    achievement: achievementScore,
    project: projectScore,
    expression: expressionScore,
  };

  const comments = {
    skills: commentFor('skills', {
      total: requirements.length,
      matched: matchedReqs.length,
      missingHigh: missingReqs.filter((r) => r.importance === '高').length,
    }),
    experience: commentFor('experience', {
      hasExperience,
      bulletCount: allBullets.length,
      coverage: Math.round(expCoverage * 100),
    }),
    achievement: commentFor('achievement', { total: allBullets.length, quantified: quantified.length }),
    project: commentFor('project', {
      hasProject: Boolean(projectText),
      bulletCount: projectBullets.length,
      overlap: projectOverlap,
    }),
    expression: commentFor('expression', { sections: sectionCount, length: resume.length }),
  };

  const dimensions = ANALYSIS_DIMENSIONS.map((dim) => ({
    key: dim.key,
    name: dim.name,
    weight: dim.weight,
    score: scores[dim.key],
    comment: comments[dim.key],
  }));

  let overall = Math.round(dimensions.reduce((sum, d) => sum + d.score * d.weight, 0));
  const highMissing = missingReqs.filter((r) => r.importance === '高').length;
  if (highMissing >= 4) overall -= 6;
  else if (highMissing >= 2) overall -= 3;
  else if (highMissing === 1) overall -= 1;
  if (!sections.experience.trim() && !sections.projects.trim()) overall -= 4;
  overall = clamp(overall, 25, 96);

  const matchedKeywords = matchedReqs.map((r) => r.name).slice(0, 12);
  const missingKeywords = missingReqs.slice(0, 10).map((r) => ({
    keyword: r.name,
    importance: r.importance,
    suggestion: missingSuggestion(r.name, r.importance),
  }));

  // ---------- 改写建议 ----------
  const rewrites = [];
  const topMissing = missingReqs.filter((r) => r.importance === '高').slice(0, 2);
  if (topMissing.length) {
    const names = topMissing.map((r) => r.name).join('、');
    rewrites.push({
      original: '（简历未体现）',
      improved: `在「项目经历」中新增一条：围绕 ${names} 完成一项真实任务，写清使用场景、你的动作与可验证结果。`,
      reason: '岗位明确要求，但简历缺少对应证据；请用真实经历补齐，切勿虚构。',
      priority: 'P0',
    });
  }

  const rewriteCandidates = allBullets
    .map((text) => ({ text, weak: Boolean(startsWithWeak(text)), hasQuant: QUANT_RE.test(text) }))
    .filter((x) => x.weak || !x.hasQuant)
    .sort((a, b) => Number(b.weak) - Number(a.weak) || Number(a.hasQuant) - Number(b.hasQuant))
    .slice(0, 4);

  for (const item of rewriteCandidates) {
    rewrites.push({
      original: clip(item.text, 120),
      improved: improveBullet(item.text),
      reason: item.weak
        ? '以弱动词开头，弱化了个人的主动性。改用更强动作并补上结果；动词强度请按真实职责调整。'
        : '只有职责描述，缺少结果与影响力。建议补充可验证的量化产出。',
      priority: !item.hasQuant ? 'P1' : 'P2',
    });
  }

  const uniqueRewrites = [];
  for (const r of rewrites) {
    if (!uniqueRewrites.some((x) => x.original === r.original)) uniqueRewrites.push(r);
  }

  // ---------- 面试风险点 ----------
  const risks = [];
  const skillSectionText = sections.skills || '';
  const listedSkills = detectSkills(skillSectionText);
  const evidenceIds = new Set(evidenceSkills.map((s) => s.id));
  for (const skill of listedSkills) {
    if (risks.length >= 2) break;
    if (!evidenceIds.has(skill.id)) {
      risks.push({
        claim: `技能栏列出「${skill.name}」`,
        why: '实习/项目中没有使用证据，容易被判断为“只了解、未实践”。',
        question: `请举一个你用${skill.name}解决实际问题的例子。`,
      });
    }
  }

  const quantBullets = allBullets.filter((b) => QUANT_RE.test(b)).slice(0, 2);
  for (const bullet of quantBullets) {
    if (risks.length >= 6) break;
    risks.push({
      claim: clip(bullet, 80),
      why: '有结果数字，但没有交代你的个人贡献与数据口径，面试官会怀疑真实性。',
      question: '这个结果中你个人负责哪部分？数据是怎么统计的？',
    });
  }

  for (const req of missingReqs.filter((r) => r.importance === '高').slice(0, 2)) {
    if (risks.length >= 6) break;
    risks.push({
      claim: `岗位要求「${req.name}」，简历未见相关经历`,
      why: '硬性要求缺失，可能在简历筛选阶段就被淘汰。',
      question: `你没有${req.name}相关经验，如何证明自己能快速上手？`,
    });
  }

  if (!quantified.length && risks.length < 6) {
    risks.push({
      claim: '简历中没有量化成果',
      why: '无法判断你的产出大小与影响力，容易被归为“参与型”候选人。',
      question: '你这段经历带来了什么可衡量的变化？',
    });
  }

  const uniqueRisks = [];
  for (const r of risks) {
    if (!uniqueRisks.some((x) => x.claim === r.claim)) uniqueRisks.push(r);
  }

  // ---------- 行动清单 ----------
  const actions = [];
  if (topMissing.length) {
    actions.push(`优先补齐「${topMissing.map((r) => r.name).join('、')}」的证据：在项目/实习中补一条真实经历，写清场景与结果。`);
  }
  if (uniqueRewrites.length > 1) {
    actions.push('用「强动词 + 具体动作 + 量化结果」重写前两条经历；没有精确数字就写真实范围（如 3 天内、覆盖 20 人）。');
  }
  if (!quantified.length) {
    actions.push('给每段经历至少补 1 个可验证结果：效率、转化、覆盖人数、周期或成本变化。');
  }
  if (!sections.skills.trim()) {
    actions.push('新增「专业技能」分区，把 JD 中的关键词按熟练度分组列出，便于筛选。');
  }
  if (uniqueRisks.length) {
    actions.push(`针对简历中的 ${uniqueRisks.length} 个高风险点，各准备一个 1 分钟的追问答案。`);
  }
  actions.push('用本工具的「模拟面试」跑一轮，重点检查项目深挖题的回答。');

  const strengths = matchedKeywords.slice(0, 2);
  const gaps = missingReqs.filter((r) => r.importance === '高').slice(0, 2).map((r) => r.name);
  const summary = `${role || '目标岗位'}匹配度 ${overall} 分。${
    strengths.length ? `优势在 ${strengths.join('、')}` : '技能关键词证据不足'
  }；${gaps.length ? `主要缺口是 ${gaps.join('、')}` : '硬性要求基本覆盖'}。建议先补高优先级缺口，再用量化结果重写经历。`;

  return {
    overall,
    level: levelOf(overall),
    summary,
    dimensions,
    matchedKeywords,
    missingKeywords,
    rewrites: uniqueRewrites.slice(0, 6),
    risks: uniqueRisks.slice(0, 6),
    actions: actions.slice(0, 6),
  };
}

// ===================== 模拟面试 =====================

export function generateQuestionsOffline({ jd, resume, role = '', stage = '一面', count = 6 }) {
  const jdSkills = detectSkills(jd).sort((a, b) => b.count - a.count);
  const resumeSkillIds = new Set(detectSkills(resume).map((s) => s.id));
  const sections = splitResumeSections(resume);
  const bullets = extractBullets([sections.projects, sections.experience].filter(Boolean).join('\n') || resume);
  const projectBullets = bullets
    .filter((b) => QUANT_RE.test(b) || /项目|搭建|设计|开发|上线|从0|0到1/.test(b))
    .slice(0, 3);

  const pool = [];
  const add = (type, question, intent, difficulty = 2) => {
    if (!pool.some((p) => p.question === question)) {
      pool.push({ type, question, intent, difficulty });
    }
  };

  if (stage !== 'HR面') {
    projectBullets.slice(0, stage === '二面' ? 3 : 2).forEach((bullet, index) => {
      add(
        '项目深挖',
        `简历里写到「${clip(bullet, 42)}」。请展开讲讲：当时的背景和目标是什么，你具体做了哪些动作，最后结果如何？`,
        '验证项目真实性与个人贡献',
        index === 0 ? 2 : 3,
      );
    });

    const matched = jdSkills.filter((s) => resumeSkillIds.has(s.id)).slice(0, 2);
    for (const skill of matched) {
      add(
        '岗位专业',
        `你在简历中提到${skill.name}。请举一个实际用它解决问题的例子，并说明你当时的判断依据。`,
        '考察岗位核心技能',
        2,
      );
    }

    const missing = jdSkills.filter((s) => !resumeSkillIds.has(s.id)).slice(0, 1);
    for (const skill of missing) {
      add(
        '岗位专业',
        `这个岗位要求${skill.name}，你目前缺少直接相关经验。如果入职，你会如何在两周内补齐？`,
        '考察学习能力与迁移',
        2,
      );
    }
  }

  const productTarget = role || '这个岗位所在产品';
  const common = {
    product: [
      '岗位专业',
      `如果让你为${productTarget}设计一个 AI 辅助功能，你会怎么选择场景、定义成功指标并验证需求？`,
      '考察产品判断与验证意识',
      3,
    ],
    metrics: [
      '岗位专业',
      '一个功能上线后使用率低于预期，你会如何定位问题？会重点看哪些指标？',
      '考察数据敏感度与排查思路',
      2,
    ],
    aiEval: [
      '岗位专业',
      '你如何评估一个大模型功能的效果？如果模型经常“一本正经地胡说”，你会怎么处理？',
      '考察 AI 评估方法论',
      3,
    ],
    tradeoff: [
      '岗位专业',
      '当产品需求与技术资源冲突时，你会如何取舍？请结合一个真实例子说明。',
      '考察取舍逻辑与协作方式',
      3,
    ],
    behavior: [
      '行为面',
      '讲一次你和队友意见不一致的经历：分歧是什么，你如何推动达成一致？',
      '考察协作与冲突处理',
      2,
    ],
    failure: [
      '行为面',
      '讲一次失败的项目或决策，你从中学到了什么？',
      '考察反思能力',
      2,
    ],
    motivation: [
      '动机匹配',
      '为什么选择我们公司和这个岗位？你做过哪些准备？',
      '考察动机与稳定性',
      1,
    ],
    career: [
      '动机匹配',
      '你未来 3 年的职业规划是什么？这个岗位如何帮助你实现？',
      '考察长期规划',
      1,
    ],
    pressure: [
      '压力测试',
      '你觉得自己相比其他候选人，最大的劣势是什么？你会如何弥补？',
      '考察自我认知与抗压',
      3,
    ],
    reverse: [
      '动机匹配',
      '面试最后，你想问我们什么问题？请提出两个能体现你思考的问题。',
      '考察思考深度与主动性',
      1,
    ],
  };

  const order = {
    一面: ['product', 'metrics', 'aiEval'],
    二面: ['tradeoff', 'metrics', 'aiEval', 'pressure'],
    HR面: ['motivation', 'behavior', 'failure', 'career', 'reverse'],
  }[stage] || ['product', 'metrics', 'aiEval'];

  for (const key of order) {
    const item = common[key];
    add(item[0], item[1], item[2], item[3]);
  }

  // 不足时从通用题库补齐
  const filler = ['product', 'metrics', 'aiEval', 'tradeoff', 'behavior', 'failure', 'motivation', 'career', 'pressure'];
  for (const key of filler) {
    if (pool.length >= count) break;
    const item = common[key];
    add(item[0], item[1], item[2], item[3]);
  }

  return {
    questions: pool.slice(0, count).map((q, index) => ({
      id: `q${index + 1}`,
      type: q.type,
      question: q.question,
      intent: q.intent,
      difficulty: q.difficulty,
    })),
  };
}

function cjkBigrams(text = '') {
  const runs = String(text).match(/[一-龥]{2,}/g) || [];
  const set = new Set();
  for (const run of runs) {
    for (let i = 0; i < run.length - 1; i++) {
      const gram = run.slice(i, i + 2);
      if (!STOPWORDS.has(gram)) set.add(gram);
    }
  }
  return set;
}

function pickFollowUp(question) {
  if (/项目|介绍|讲讲|展开|经历/.test(question)) {
    return '你刚才提到的结果里，哪一部分是你独立完成的？如果重来一次，你会改哪一步？';
  }
  if (/如何|怎么|会怎么|方案|设计/.test(question)) {
    return '如果数据规模或用户量扩大 10 倍，你的方案还成立吗？瓶颈会先出现在哪？';
  }
  if (/冲突|不一致|失败|队友|团队/.test(question)) {
    return '如果对方坚持不让步，你会怎么处理？请具体说一个动作。';
  }
  if (/为什么|动机|规划|选择/.test(question)) {
    return '除了我们公司，你还在看哪些机会？为什么这个岗位排在第一？';
  }
  return '能再举一个相反的例子吗？当时你是怎么判断的？';
}

export function evaluateAnswerOffline({ question, answer, jd = '' }) {
  const text = String(answer || '').trim();
  const length = text.length;
  const signals = {
    s: /背景|当时|项目|团队|公司|学校|课程|场景|需求/.test(text),
    t: /目标|任务|负责|需要|挑战|问题|要求|指标/.test(text),
    a: /我(?:做|设计|推动|搭建|分析|调研|协调|主导|负责|实现|优化|拆解|验证|跟进)|首先|然后|接着|具体来说/.test(text),
    r: /结果|最终|上线|提升|增长|下降|降低|节省|缩短|完成|达成|复盘|\d+\s*(?:%|％|万|人|个|倍)/.test(text),
  };
  let star = 20 + (signals.s ? 20 : 0) + (signals.t ? 20 : 0) + (signals.a ? 25 : 0) + (signals.r ? 25 : 0);
  if (length < 30) star -= 15;
  star = clamp(star, 10, 95);

  const questionGrams = cjkBigrams(question);
  const answerGrams = cjkBigrams(text);
  let hit = 0;
  for (const gram of questionGrams) if (answerGrams.has(gram)) hit += 1;
  const overlapRatio = questionGrams.size ? hit / questionGrams.size : 0;
  const questionSkills = new Set(detectSkills(question).map((s) => s.id));
  const jdSkillIds = new Set(detectSkills(jd).map((s) => s.id));
  const answerSkills = detectSkills(text);
  const sharedSkillCount = answerSkills.filter((s) => questionSkills.has(s.id)).length;
  const jdSkillCount = answerSkills.filter((s) => jdSkillIds.has(s.id)).length;
  const relevance = clamp(
    45 + overlapRatio * 30 + Math.min(sharedSkillCount, 2) * 5 + Math.min(jdSkillCount, 3) * 5,
    20,
    95,
  );

  const numbers = (text.match(/\d+(?:\.\d+)?/g) || []).length;
  const causal = /因为|所以|考虑到|权衡|取舍|对比|复盘|原因是|判断依据/.test(text) ? 8 : 0;
  const lengthBonus = length >= 300 ? 25 : length >= 150 ? 20 : length >= 80 ? 12 : length >= 40 ? 5 : 0;
  const depth = clamp(35 + lengthBonus + Math.min(numbers, 3) * 6 + causal, 15, 95);

  const structureMarkers = (text.match(/首先|其次|最后|第一|第二|第三|一是|二是|①|②|1[.、]|2[.、]/g) || []).length;
  const sentences = text.split(/[。！？!?\n]/).filter((s) => s.trim().length > 2);
  const avgSentence = sentences.length ? length / sentences.length : length;
  const clarity = clamp(
    55 +
      Math.min(structureMarkers, 3) * 8 +
      (avgSentence >= 8 && avgSentence <= 50 ? 8 : 0) +
      (length >= 60 ? 5 : 0) -
      (length > 800 ? 8 : 0),
    25,
    95,
  );

  const score = Math.round(star * 0.3 + relevance * 0.25 + depth * 0.3 + clarity * 0.15);
  const verdict = score >= 85 ? '优秀' : score >= 70 ? '合格' : '需改进';

  const strengths = [];
  if (signals.r && numbers > 0) strengths.push('能用具体结果支撑观点');
  if (signals.a) strengths.push('讲到了自己的具体动作，个人贡献比较清楚');
  if (structureMarkers > 0) strengths.push('表达有层次，便于面试官跟上');
  if (relevance >= 75) strengths.push('回答紧扣问题与岗位要求');
  if (!strengths.length) strengths.push('回答切题、态度完整，具备继续追问的基础');

  const gaps = [];
  if (!signals.r) gaps.push('缺少可验证的结果（数据、变化、产出）');
  if (!signals.a) gaps.push('「我」的具体动作不够清楚，容易变成团队视角');
  if (!signals.t) gaps.push('没有交代任务目标或成功标准');
  if (!signals.s) gaps.push('背景交代不足，面试官难以理解上下文');
  if (numbers === 0) gaps.push('没有数字，结果的说服力偏弱');
  if (length < 60) gaps.push('回答偏短，信息量不足');
  if (length > 800) gaps.push('回答偏长，重点不够突出');

  const improvedAnswer = [
    '按 STAR 结构重述，会更像高分回答：',
    '背景：当时的项目/业务场景与目标是什么（1-2 句）。',
    `任务：你负责的部分与成功标准；可以先保留回答里的「${clip(text, 28)}」。`,
    '行动：挑 2-3 个你亲自做的关键动作，说明为什么这么做、如何取舍。',
    '结果：给出可量化变化 + 一句复盘（哪里还能更好）。',
  ].join('\n');

  const tip = numbers === 0
    ? '每个回答至少放 1 个数字（覆盖人数、提升比例、周期），比“效果很好”有说服力得多。'
    : !signals.r
      ? '结尾一定落到结果：做完之后业务/用户发生了什么变化？'
      : !signals.a
        ? '多使用“我判断/我推动/我设计”，让面试官听清你的个人贡献。'
        : '回答已经比较完整，下一步是把结论前置，控制在 2 分钟内。';

  return {
    score,
    verdict,
    dimensions: {
      star,
      relevance,
      depth,
      clarity,
    },
    strengths: strengths.slice(0, 3),
    gaps: gaps.slice(0, 4),
    improvedAnswer,
    followUp: pickFollowUp(question),
    tip,
  };
}

export function buildReportOffline({ transcript = [], jd = '' }) {
  const turns = transcript.filter((t) => t && t.feedback);
  const weights = turns.map((_, index) => 1 + index * 0.08);
  const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
  const overallScore = Math.round(
    turns.reduce((sum, turn, index) => sum + clamp(turn.feedback.score ?? 60, 0, 100) * weights[index], 0) /
      weightSum,
  );

  const dimensionComments = {
    star: (s) => (s >= 80 ? '回答结构完整，能快速让面试官抓住重点。' : s >= 65 ? '结构基本成立，但部分回答缺少结果或背景。' : 'STAR 要素缺失明显，回答容易散。'),
    relevance: (s) => (s >= 80 ? '能持续回到岗位要求与问题本身。' : s >= 65 ? '整体切题，但部分回答偏离考察点。' : '回答与岗位要求的连接偏弱，需要多做岗位拆解。'),
    depth: (s) => (s >= 80 ? '细节和数据充分，经得起追问。' : s >= 65 ? '有一定细节，但量化与取舍讲得不够。' : '回答偏表面，缺少具体动作、数据与判断依据。'),
    clarity: (s) => (s >= 80 ? '表达清楚，节奏合适。' : s >= 65 ? '表达可理解，个别回答偏长或重点后置。' : '表达需要更聚焦，先结论后展开。'),
  };

  const dimensions = INTERVIEW_DIMENSIONS.map((dim) => {
    const values = turns.map((t) => Number(t.feedback?.dimensions?.[dim.key]) || 60);
    const score = values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
    return { name: dim.name, score, comment: dimensionComments[dim.key](score) };
  });

  const highlights = [];
  for (const turn of turns) {
    for (const item of turn.feedback?.strengths || []) {
      if (!highlights.includes(item)) highlights.push(item);
    }
  }
  if (!highlights.length) highlights.push('完成了整场模拟，具备继续练习的基础。');

  const risks = [];
  for (const turn of turns) {
    for (const item of turn.feedback?.gaps || []) {
      if (!risks.includes(item)) risks.push(item);
    }
  }
  if (!risks.length) risks.push('暂未发现明显短板，可通过提高题目难度继续验证。');

  const answerReviews = turns.map((turn) => ({
    question: clip(turn.question, 110),
    score: clamp(turn.feedback?.score ?? 60, 0, 100),
    summary: turn.feedback?.gaps?.[0] || turn.feedback?.strengths?.[0] || '回答基本完整。',
  }));

  const likelyFollowups = [];
  for (const turn of turns) {
    const f = turn.feedback?.followUp;
    if (f && !likelyFollowups.includes(f)) likelyFollowups.push(f);
  }
  const missingSkills = detectSkills(jd)
    .filter((s) => !detectSkills(transcript.map((t) => t.answer || '').join('\n')).some((a) => a.id === s.id))
    .slice(0, 2);
  for (const skill of missingSkills) {
    const question = `岗位要求${skill.name}，如果面试官继续追问你的实践细节，你准备怎么回答？`;
    if (!likelyFollowups.includes(question)) likelyFollowups.push(question);
  }
  if (!likelyFollowups.length) likelyFollowups.push('如果让你重新做一次这个项目，你会改变哪一步？');

  const lowest = [...dimensions].sort((a, b) => a.score - b.score)[0];
  const nextSteps = [
    `优先补强「${lowest?.name || '结构化表达'}」：用 STAR 模板重写得分最低的 2 个回答，并录音复述。`,
    '每个项目回答至少准备 1 个数字（规模、提升幅度、周期）和 1 个取舍点（为什么这么做）。',
    '把 JD 中的高频关键词逐条对应到自己的经历，确保每个关键词都有可讲的例子。',
    '针对本场出现的追问，写出一句话结论 + 两层展开，练习 30 秒内讲清。',
    '三天后再完整跑一场模拟面试，对比四个维度的分数变化。',
  ];

  const level = overallScore >= 85 ? '表现优秀' : overallScore >= 70 ? '基本合格' : '需要重点提升';
  const summary = `本场模拟面试总分 ${overallScore}，${level}。${
    lowest ? `当前最短板是「${lowest.name}」，` : ''
  }建议先用 STAR 重写低分回答，再针对岗位关键词补齐例子。`;

  return {
    overallScore,
    level,
    dimensions,
    highlights: highlights.slice(0, 4),
    risks: risks.slice(0, 4),
    answerReviews,
    likelyFollowups: likelyFollowups.slice(0, 5),
    nextSteps: nextSteps.slice(0, 5),
    summary,
  };
}
