// 三个核心任务的 Prompt。共同原则：证据导向、禁止编造、严格 JSON、中文短句。

const SYSTEM_PROMPT = `你是一位有 10 年招聘经验的资深面试官与招聘负责人，长期负责互联网产品、数据与 AI 岗位的招聘。
工作原则：
1. 证据导向：所有判断都必须基于用户提供的 JD 与简历原文，不脑补、不编造经历、公司、项目或数据。
2. 具体可执行：建议要能直接落到简历文字或回答里，避免“提升沟通能力”这类空话。
3. 严格 JSON：只输出一个合法 JSON 对象，不要 markdown 代码块、不要解释、不要注释、不要尾随逗号。
4. 全部使用中文，短句，信息密度高。`;

function truncate(text, max) {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max)}\n……（内容过长已截断）` : s;
}

const ANALYSIS_SCHEMA = `{
  "overall": 0,
  "level": "高匹配 | 中匹配 | 低匹配",
  "summary": "不超过 80 字的总体判断",
  "dimensions": [
    { "key": "skills", "name": "技能关键词", "score": 0, "comment": "不超过 60 字，引用证据" },
    { "key": "experience", "name": "经验相关度", "score": 0, "comment": "" },
    { "key": "achievement", "name": "成果量化", "score": 0, "comment": "" },
    { "key": "project", "name": "项目匹配度", "score": 0, "comment": "" },
    { "key": "expression", "name": "表达结构", "score": 0, "comment": "" }
  ],
  "matchedKeywords": ["简历中命中 JD 的技能或关键词"],
  "missingKeywords": [
    { "keyword": "缺失关键词", "importance": "高 | 中 | 低", "suggestion": "不超过 40 字的补齐建议" }
  ],
  "rewrites": [
    {
      "original": "逐字摘自简历的原文",
      "improved": "改写后的表达，缺数据用（补充真实数据）占位",
      "reason": "不超过 50 字的修改理由",
      "priority": "P0 | P1 | P2"
    }
  ],
  "risks": [
    { "claim": "简历中的具体表述", "why": "面试官为何会质疑", "question": "可能被追问的原话" }
  ],
  "actions": ["按优先级排序、可直接执行的行动"]
}`;

export function buildAnalyzeMessages({ jd, resume, role = '' }) {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `请以目标岗位面试官的视角，评估这份简历与岗位的匹配度。

【目标岗位】${role || '未填写，请从 JD 推断'}

【岗位 JD】
<<<
${truncate(jd, 6000)}
>>>

【候选人简历】
<<<
${truncate(resume, 10000)}
>>>

评估要求：
- 五个维度的权重固定为：技能关键词 30%、经验相关度 25%、成果量化 20%、项目匹配度 15%、表达结构 10%。
- overall 为五维加权分；若岗位硬性要求明显缺失，可在此基础上再扣 2-10 分。
- 分数要有区分度：90 分以上仅限多项强证据；60-75 分为基本达标；40 分以下为明显不匹配。
- matchedKeywords 只列 JD 中要求且简历有证据的词；missingKeywords 只列 JD 明确要求但简历没有证据的词，importance 按 JD 语境判断。
- rewrites 3-6 条：original 必须逐字摘自简历；improved 可以改写措辞，但不得编造数字、公司或项目，缺少数据时用「（补充真实数据）」占位。
- risks 3-5 条：面试官看到这份简历后最可能怀疑或追问的具体点，claim 引用原文。
- actions 4-6 条，按优先级排序，可直接执行。
- 不要输出 schema 之外的字段。

只输出如下 JSON 结构：
${ANALYSIS_SCHEMA}`,
    },
  ];
}

const QUESTIONS_SCHEMA = `{
  "questions": [
    {
      "id": "q1",
      "type": "项目深挖 | 岗位专业 | 行为面 | 动机匹配 | 压力测试",
      "question": "具体的面试问题",
      "intent": "考察点，不超过 30 字",
      "difficulty": 1
    }
  ]
}`;

export function buildQuestionsMessages({ jd, resume, role = '', stage = '一面', count = 6, difficulty = '进阶' }) {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `请基于下面的岗位 JD 与候选人简历，为一场「${stage}」模拟面试出 ${count} 道题。

【目标岗位】${role || '未填写，请从 JD 推断'}
【难度】${difficulty}（1 基础、2 进阶、3 高压）

【岗位 JD】
<<<
${truncate(jd, 5000)}
>>>

【候选人简历】
<<<
${truncate(resume, 8000)}
>>>

出题要求：
- type 只能从「项目深挖、岗位专业、行为面、动机匹配、压力测试」中选择。
- 至少 2 道「项目深挖」，必须引用简历中的具体项目或经历，不能泛泛而问。
- 覆盖：项目真实性与个人贡献、岗位核心技能、产品/业务判断、协作或动机（按面试轮次调整）。
- 问题要具体、可追问，避免“请自我介绍”这类泛题；最多保留 1 道基础题。
- 问题之间不要重复。
- difficulty 取 1-3，整体难度按「${difficulty}」调整。

只输出如下 JSON 结构：
${QUESTIONS_SCHEMA}`,
    },
  ];
}

const TURN_SCHEMA = `{
  "score": 0,
  "verdict": "优秀 | 合格 | 需改进",
  "dimensions": { "star": 0, "relevance": 0, "depth": 0, "clarity": 0 },
  "strengths": ["具体亮点"],
  "gaps": ["具体漏洞"],
  "improvedAnswer": "基于候选人已有事实的示范回答",
  "followUp": "针对最大漏洞的一句追问",
  "tip": "一句立即可执行的建议"
}`;

function formatHistory(history) {
  if (!Array.isArray(history) || !history.length) return '（这是本轮面试的第一个回答）';
  return history
    .slice(-4)
    .map((item, index) => {
      const q = truncate(item?.question || '', 120);
      const a = truncate(item?.answer || '', 260);
      const score = item?.feedback?.score ?? item?.score;
      return `第 ${index + 1} 轮\n问题：${q}\n回答：${a}${score != null ? `\n得分：${score}` : ''}`;
    })
    .join('\n\n');
}

export function buildTurnMessages({ jd, resume, question, answer, history = [] }) {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `你正在扮演目标岗位的面试官。候选人刚回答了下面这个问题，请评估回答并给出追问。

【岗位 JD】
<<<
${truncate(jd, 4000)}
>>>

【简历摘要】
<<<
${truncate(resume, 6000)}
>>>

【本轮问题】
${truncate(question, 500)}

【候选人的回答】
<<<
${truncate(answer, 4000)}
>>>

【此前对话摘要】
${formatHistory(history)}

评估要求：
- 严格基于回答内容评分，不因文笔好坏加减分；score 为 0-100 的整数。
- dimensions：star（STAR 结构）、relevance（与问题和岗位的相关性）、depth（细节与思考深度）、clarity（表达清晰度），各 0-100。
- verdict：85 分及以上为「优秀」，70-84 为「合格」，70 以下为「需改进」。
- strengths 与 gaps 各 1-3 条，必须具体：引用回答中的内容，或明确指出缺失了什么。
- improvedAnswer：基于候选人已有事实重写一版高分回答，保持事实不变；缺少的信息用「（补充……）」占位，禁止编造。
- followUp：针对回答中最大漏洞的一句话追问，具体、有压迫感但不冒犯。
- tip：一句可以立刻执行的改进建议。
- 不要重复此前对话里已经问过的问题。

只输出如下 JSON 结构：
${TURN_SCHEMA}`,
    },
  ];
}

const REPORT_SCHEMA = `{
  "overallScore": 0,
  "level": "表现优秀 | 基本合格 | 需要重点提升",
  "dimensions": [
    { "name": "结构化表达", "score": 0, "comment": "不超过 60 字" },
    { "name": "岗位相关性", "score": 0, "comment": "" },
    { "name": "回答深度", "score": 0, "comment": "" },
    { "name": "表达清晰度", "score": 0, "comment": "" }
  ],
  "highlights": ["具体亮点"],
  "risks": ["具体短板"],
  "answerReviews": [
    { "question": "题目简写", "score": 0, "summary": "不超过 40 字" }
  ],
  "likelyFollowups": ["高概率追问"],
  "nextSteps": ["7 天内可执行的训练动作"],
  "summary": "不超过 120 字的总结"
}`;

export function buildReportMessages({ jd, resume, transcript = [], role = '' }) {
  const formatted = transcript
    .map((turn, index) => {
      const feedback = turn?.feedback || {};
      const dims = feedback.dimensions || {};
      return [
        `第 ${index + 1} 题：${truncate(turn?.question || '', 200)}`,
        `回答：${truncate(turn?.answer || '', 600)}`,
        `得分：${feedback.score ?? '未评分'}`,
        `维度：star ${dims.star ?? '-'} / relevance ${dims.relevance ?? '-'} / depth ${dims.depth ?? '-'} / clarity ${dims.clarity ?? '-'}`,
        `漏洞：${(feedback.gaps || []).join('；') || '无'}`,
      ].join('\n');
    })
    .join('\n\n');

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `请汇总评估下面这场模拟面试，并给出可执行的复盘。

【目标岗位】${role || '未填写'}
【岗位 JD】
<<<
${truncate(jd, 4000)}
>>>

【简历摘要】
<<<
${truncate(resume, 6000)}
>>>

【面试记录】
<<<
${truncate(formatted, 12000)}
>>>

汇总要求：
- overallScore 为各题得分加权平均（后几题权重略高）。
- dimensions 固定为四维：结构化表达、岗位相关性、回答深度、表达清晰度，各 0-100，comment 不超过 60 字。
- highlights 3-4 条，必须是本场回答中真实出现的具体表现。
- risks 3-4 条，必须指出具体短板，不要泛泛而谈。
- answerReviews 逐题回顾，question 用原题简写，summary 点出最关键的问题。
- likelyFollowups 3-5 个真实面试中高概率出现的追问。
- nextSteps 4-5 条，7 天内可以执行。
- 不要编造面试记录中没有的内容。

只输出如下 JSON 结构：
${REPORT_SCHEMA}`,
    },
  ];
}
