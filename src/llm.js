// OpenAI 兼容接口客户端：超时、重试、JSON 解析兜底、response_format 兼容处理。

export class LLMError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'LLMError';
    this.code = code;
    this.status = status;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function normalizeBaseUrl(input) {
  let url = String(input || '').trim().replace(/\/+$/, '');
  if (!url) throw new LLMError('bad-config', '请填写模型接口地址 Base URL');
  if (!/^https?:\/\//i.test(url)) {
    throw new LLMError('bad-config', 'Base URL 需要以 http:// 或 https:// 开头');
  }
  if (/\/chat\/completions$/i.test(url)) return url;
  if (/\/v1$/i.test(url)) return `${url}/chat/completions`;
  return `${url}/v1/chat/completions`;
}

function mapHttpStatus(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not-found';
  if (status === 429) return 'rate-limit';
  if (status >= 500) return 'server';
  return 'http';
}

async function request(config, body, timeoutMs) {
  const url = normalizeBaseUrl(config.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const rawText = await response.text();
    let payload = null;
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const message =
        payload?.error?.message ||
        payload?.message ||
        rawText.slice(0, 300) ||
        `HTTP ${response.status}`;
      throw new LLMError(mapHttpStatus(response.status), message, response.status);
    }
    if (!payload) throw new LLMError('bad-response', '模型服务返回的内容不是合法 JSON');

    const message = payload.choices?.[0]?.message;
    let content = message?.content ?? payload.choices?.[0]?.text ?? '';
    if (Array.isArray(content)) {
      content = content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
    }
    if (typeof content !== 'string' || !content.trim()) {
      throw new LLMError('empty-response', '模型返回为空，请换一个模型或稍后重试');
    }
    return { content, usage: payload.usage || null, model: payload.model || config.model };
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new LLMError('timeout', `模型响应超时（${Math.round(timeoutMs / 1000)} 秒）`);
    }
    if (error instanceof LLMError) throw error;
    const detail = error?.cause?.code || error?.message || '网络错误';
    throw new LLMError('network', `无法连接模型服务：${detail}`);
  } finally {
    clearTimeout(timer);
  }
}

function shouldRetry(error) {
  return error.code === 'rate-limit' || error.code === 'server' || error.code === 'network';
}

export function parseJSONLoose(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  let source = rawText.trim();
  source = source.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();

  const candidates = [source];
  const firstBrace = source.indexOf('{');
  const lastBrace = source.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(source.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object') return value;
    } catch {
      // 尝试修掉常见的尾随逗号
    }
    try {
      const value = JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1'));
      if (value && typeof value === 'object') return value;
    } catch {
      // ignore
    }
  }
  return null;
}

async function attemptChat({
  config,
  messages,
  temperature = 0.3,
  maxTokens = 2600,
  timeoutMs = 45000,
  jsonMode = true,
}) {
  const body = {
    model: config.model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
  };
  if (jsonMode) body.response_format = { type: 'json_object' };

  let content;
  try {
    const result = await request(config, body, timeoutMs);
    content = result.content;
  } catch (error) {
    if (jsonMode && error.status === 400 && /response_format|json_object|unsupported/i.test(error.message)) {
      throw new LLMError('unsupported-json-mode', error.message, 400);
    }
    if (!shouldRetry(error)) throw error;
    await sleep(700);
    const result = await request(config, body, timeoutMs);
    content = result.content;
  }

  let parsed = parseJSONLoose(content);
  if (parsed) return parsed;

  // 修复重试：只要求模型把上一条输出修成合法 JSON
  const repairBody = {
    model: config.model,
    messages: [
      ...messages,
      { role: 'assistant', content },
      {
        role: 'user',
        content: '你上一条输出不是合法 JSON。请只输出修复后的合法 JSON 对象，不要代码块、不要解释、不要新增内容。',
      },
    ],
    temperature: 0,
    max_tokens: maxTokens,
    stream: false,
  };
  try {
    const repaired = await request(config, repairBody, timeoutMs);
    parsed = parseJSONLoose(repaired.content);
  } catch (error) {
    if (error instanceof LLMError) throw error;
    throw new LLMError('invalid-json', '模型返回的 JSON 无法解析');
  }
  if (!parsed) throw new LLMError('invalid-json', '模型返回的 JSON 无法解析');
  return parsed;
}

export async function chatJSON(options) {
  try {
    return await attemptChat({ ...options, jsonMode: true });
  } catch (error) {
    if (error.code === 'unsupported-json-mode') {
      // 部分兼容接口不支持 response_format，去掉参数再试一次
      return attemptChat({ ...options, jsonMode: false });
    }
    throw error;
  }
}

export async function testConnection(config) {
  const startedAt = Date.now();
  const result = await request(
    config,
    {
      model: config.model,
      messages: [{ role: 'user', content: '请只回复两个字符：OK' }],
      temperature: 0,
      max_tokens: 8,
      stream: false,
    },
    20000,
  );
  return {
    latencyMs: Date.now() - startedAt,
    model: result.model,
    sample: result.content.trim().slice(0, 40),
  };
}
