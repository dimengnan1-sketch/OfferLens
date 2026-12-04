import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { VERSION, STAGES } from './src/constants.js';
import { analyzeOffline, generateQuestionsOffline, evaluateAnswerOffline, buildReportOffline } from './src/offline.js';
import { chatJSON, testConnection, LLMError } from './src/llm.js';
import { buildAnalyzeMessages, buildQuestionsMessages, buildTurnMessages, buildReportMessages } from './src/prompts.js';
import { normalizeAnalysis, normalizeQuestions, normalizeTurn, normalizeReport } from './src/schema.js';

// 本地 ESM 运行时用 import.meta.url；被 Serverless 打包成 CJS 时 import.meta 不可用，回退到 cwd。
const SERVER_DIR = (() => {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
})();
const PUBLIC_DIR = path.join(SERVER_DIR, 'public');

// 读取 .env（Node 20.12+ 内置；没有该文件也不影响运行）
try {
  if (typeof process.loadEnvFile === 'function') process.loadEnvFile(path.join(SERVER_DIR, '.env'));
} catch {
  // 忽略：使用环境变量或页面内配置
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const API_METHODS = {
  '/api/health': 'GET',
  '/api/config/test': 'POST',
  '/api/analyze': 'POST',
  '/api/interview/questions': 'POST',
  '/api/interview/turn': 'POST',
  '/api/interview/report': 'POST',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function baseHeaders(extra = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    ...extra,
  };
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(
    status,
    baseHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body),
    }),
  );
  res.end(body);
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return json(res, 405, { error: { code: 'method', message: '不支持的请求方法' } });
  }
  const relativePath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${relativePath}`);
  const relative = path.relative(PUBLIC_DIR, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return json(res, 404, { error: { code: 'not-found', message: '页面不存在' } });
  }
  try {
    const data = await readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(
      200,
      baseHeaders({
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Length': data.length,
      }),
    );
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    json(res, 404, { error: { code: 'not-found', message: '页面不存在' } });
  }
}

function readBody(req, limit = 1_500_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let finished = false;
    req.on('data', (chunk) => {
      if (finished) return;
      size += chunk.length;
      if (size > limit) {
        finished = true;
        reject(new HttpError(413, '请求内容过大，请精简 JD 或简历'));
        req.resume(); // 丢弃剩余数据，让 413 响应仍能送达客户端
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (finished) return;
      finished = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new HttpError(400, '请求体不是合法 JSON'));
      }
    });
    req.on('error', (error) => {
      if (!finished) {
        finished = true;
        reject(error);
      }
    });
  });
}

function headerValue(value) {
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return String(value || '').trim();
}

function getConfig(req) {
  const apiKey = headerValue(req.headers['x-llm-key']) || String(process.env.LLM_API_KEY || '').trim();
  const baseUrl =
    headerValue(req.headers['x-llm-base-url']) ||
    String(process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1').trim();
  const model =
    headerValue(req.headers['x-llm-model']) || String(process.env.LLM_MODEL || 'deepseek-chat').trim();
  return { apiKey, baseUrl, model };
}

function requireText(body, field, { label, min = 1, max = 20000 }) {
  const value = typeof body[field] === 'string' ? body[field].trim() : '';
  if (value.length < min) throw new HttpError(400, `${label}内容太短，请至少填写 ${min} 个字符`);
  return value.slice(0, max);
}

function optionalText(value, max = 60) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function sanitize(message) {
  return String(message || '')
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
    .replace(/\s+/g, ' ')
    .slice(0, 160);
}

function llmErrorMessage(error) {
  if (!(error instanceof LLMError)) return sanitize(error.message) || '未知错误';
  switch (error.code) {
    case 'timeout':
      return '模型响应超时';
    case 'auth':
      return 'API Key 无效或没有权限';
    case 'rate-limit':
      return '模型服务限流';
    case 'network':
      return '无法连接模型服务';
    case 'invalid-json':
      return '模型返回格式异常';
    case 'empty-response':
      return '模型返回为空';
    case 'not-found':
      return '接口地址或模型名不存在';
    case 'bad-config':
      return sanitize(error.message);
    default:
      return sanitize(error.message) || '模型调用失败';
  }
}

function describeError(error) {
  return `${llmErrorMessage(error)}，已切换离线引擎`;
}

async function withFallback({ config, llm, offline }) {
  const startedAt = Date.now();
  if (!config.apiKey) {
    const data = await offline();
    return {
      data,
      meta: {
        mode: 'offline',
        model: '本地规则引擎',
        latencyMs: Date.now() - startedAt,
        fallbackReason: '未配置 API Key，使用离线规则引擎',
      },
    };
  }
  try {
    const data = await llm();
    return {
      data,
      meta: { mode: 'llm', model: config.model, latencyMs: Date.now() - startedAt },
    };
  } catch (error) {
    console.warn(`[llm] ${error.code || 'error'}: ${sanitize(error.message)}`);
    const data = await offline();
    return {
      data,
      meta: {
        mode: 'offline',
        model: '本地规则引擎',
        latencyMs: Date.now() - startedAt,
        fallbackReason: describeError(error),
      },
    };
  }
}

function normalizeTranscript(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, 16)
    .map((turn) => {
      if (!turn || typeof turn.question !== 'string' || typeof turn.answer !== 'string') return null;
      const feedback = turn.feedback && typeof turn.feedback === 'object' ? turn.feedback : null;
      return {
        question: turn.question.slice(0, 1200),
        answer: turn.answer.slice(0, 5000),
        feedback: feedback
          ? {
              score: Number(feedback.score) || 0,
              dimensions: feedback.dimensions && typeof feedback.dimensions === 'object' ? feedback.dimensions : {},
              gaps: Array.isArray(feedback.gaps) ? feedback.gaps.slice(0, 4) : [],
              strengths: Array.isArray(feedback.strengths) ? feedback.strengths.slice(0, 4) : [],
              followUp: typeof feedback.followUp === 'string' ? feedback.followUp.slice(0, 300) : '',
            }
          : undefined,
      };
    })
    .filter(Boolean);
}

function normalizeHistory(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(-10)
    .map((item) => {
      if (!item || typeof item.question !== 'string' || typeof item.answer !== 'string') return null;
      return {
        question: item.question.slice(0, 800),
        answer: item.answer.slice(0, 3000),
        feedback: item.feedback && typeof item.feedback === 'object'
          ? { score: Number(item.feedback.score) || 0 }
          : undefined,
      };
    })
    .filter(Boolean);
}

async function handleAnalyze(req, res) {
  const body = await readBody(req);
  const jd = requireText(body, 'jd', { label: '岗位 JD', min: 20, max: 12000 });
  const resume = requireText(body, 'resume', { label: '简历', min: 50, max: 20000 });
  const role = optionalText(body.role, 60);
  const config = getConfig(req);

  const { data, meta } = await withFallback({
    config,
    llm: async () =>
      normalizeAnalysis(
        await chatJSON({
          config,
          messages: buildAnalyzeMessages({ jd, resume, role }),
          temperature: 0.25,
          maxTokens: 2600,
        }),
      ),
    offline: () => analyzeOffline({ jd, resume, role }),
  });

  json(res, 200, { ...data, meta });
}

async function handleQuestions(req, res) {
  const body = await readBody(req);
  const jd = requireText(body, 'jd', { label: '岗位 JD', min: 20, max: 12000 });
  const resume = requireText(body, 'resume', { label: '简历', min: 50, max: 20000 });
  const role = optionalText(body.role, 60);
  const stage = STAGES.includes(body.stage) ? body.stage : '一面';
  const count = Math.min(10, Math.max(3, Number(body.count) || 6));
  const difficulty = ['基础', '进阶', '高压'].includes(body.difficulty) ? body.difficulty : '进阶';
  const config = getConfig(req);

  const { data, meta } = await withFallback({
    config,
    llm: async () =>
      normalizeQuestions(
        await chatJSON({
          config,
          messages: buildQuestionsMessages({ jd, resume, role, stage, count, difficulty }),
          temperature: 0.5,
          maxTokens: 2400,
        }),
      ),
    offline: () => generateQuestionsOffline({ jd, resume, role, stage, count, difficulty }),
  });

  json(res, 200, { ...data, meta });
}

async function handleTurn(req, res) {
  const body = await readBody(req);
  const jd = requireText(body, 'jd', { label: '岗位 JD', min: 20, max: 12000 });
  const resume = requireText(body, 'resume', { label: '简历', min: 50, max: 20000 });
  const question = requireText(body, 'question', { label: '面试问题', min: 2, max: 1000 });
  const answer = requireText(body, 'answer', { label: '回答', min: 2, max: 6000 });
  const history = normalizeHistory(body.history);
  const config = getConfig(req);

  const { data, meta } = await withFallback({
    config,
    llm: async () =>
      normalizeTurn(
        await chatJSON({
          config,
          messages: buildTurnMessages({ jd, resume, question, answer, history }),
          temperature: 0.3,
          maxTokens: 2000,
        }),
      ),
    offline: () => evaluateAnswerOffline({ question, answer, jd, resume, history }),
  });

  json(res, 200, { ...data, meta });
}

async function handleReport(req, res) {
  const body = await readBody(req);
  const jd = requireText(body, 'jd', { label: '岗位 JD', min: 20, max: 12000 });
  const resume = requireText(body, 'resume', { label: '简历', min: 50, max: 20000 });
  const role = optionalText(body.role, 60);
  const transcript = normalizeTranscript(body.transcript);
  if (!transcript.length) throw new HttpError(400, '还没有任何面试回答，无法生成报告');
  const config = getConfig(req);

  const { data, meta } = await withFallback({
    config,
    llm: async () =>
      normalizeReport(
        await chatJSON({
          config,
          messages: buildReportMessages({ jd, resume, transcript, role }),
          temperature: 0.25,
          maxTokens: 2600,
        }),
      ),
    offline: () => buildReportOffline({ jd, resume, transcript }),
  });

  json(res, 200, { ...data, meta });
}

async function handleTestConfig(req, res) {
  await readBody(req); // 消费请求体，配置本身来自请求头
  const config = getConfig(req);
  if (!config.apiKey) throw new HttpError(400, '请先填写 API Key');
  if (!config.baseUrl) throw new HttpError(400, '请填写 Base URL');
  if (!config.model) throw new HttpError(400, '请填写模型名');
  try {
    const result = await testConnection(config);
    json(res, 200, { ok: true, ...result });
  } catch (error) {
    json(res, 502, { ok: false, code: error.code || 'error', message: llmErrorMessage(error) });
  }
}

async function handleApi(req, res, pathname) {
  const expectedMethod = API_METHODS[pathname];
  if (!expectedMethod) throw new HttpError(404, '接口不存在');
  if (req.method !== expectedMethod) throw new HttpError(405, '不支持的请求方法');
  switch (pathname) {
    case '/api/health':
      return json(res, 200, {
        ok: true,
        version: VERSION,
        node: process.version,
        llmConfigured: Boolean(String(process.env.LLM_API_KEY || '').trim()),
        defaultModel: String(process.env.LLM_MODEL || 'deepseek-chat'),
      });
    case '/api/config/test':
      return handleTestConfig(req, res);
    case '/api/analyze':
      return handleAnalyze(req, res);
    case '/api/interview/questions':
      return handleQuestions(req, res);
    case '/api/interview/turn':
      return handleTurn(req, res);
    case '/api/interview/report':
      return handleReport(req, res);
    default:
      throw new HttpError(404, '接口不存在');
  }
}

async function handleRequest(req, res) {
  const startedAt = Date.now();
  let pathname = '/';
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
    if (pathname === '/api/health' && req.method === 'GET') return await handleApi(req, res, pathname);
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
    return await serveStatic(req, res, pathname);
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error(`[error] ${req.method} ${pathname}`, error);
    const message = status >= 500 ? '服务器内部错误' : error.message;
    if (!res.headersSent) {
      json(res, status, { error: { code: error.code || 'error', message } });
    } else {
      res.end();
    }
  } finally {
    if (process.env.DEBUG) {
      console.log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - startedAt}ms`);
    }
  }
}

const basePort = Number(process.env.PORT) || 3000;
const host = String(process.env.HOST || '127.0.0.1').trim() || '127.0.0.1';
let portAttempts = 0;

function start(port) {
  const server = http.createServer(handleRequest);
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' && portAttempts < 8) {
      portAttempts += 1;
      start(port + 1);
      return;
    }
    console.error(`启动失败：${error.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const envConfig = getConfig({ headers: {} });
    const shownHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
    const displayHost = shownHost.includes(':') ? `[${shownHost}]` : shownHost;
    console.log('');
    console.log(`  OfferLens 职镜  v${VERSION}`);
    console.log(`  ➜  http://${displayHost}:${port}  (绑定 ${host})`);
    console.log(
      envConfig.apiKey
        ? `  模型：${envConfig.model}  ${envConfig.baseUrl}`
        : '  未配置 API Key，使用离线规则引擎（可在页面「设置」中配置模型）',
    );
    console.log('');
  });
}

export { handleRequest };

// 直接运行 `node server.js` 时才启动 HTTP 服务；被 Serverless 函数 import 时不自启。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start(basePort);
}
