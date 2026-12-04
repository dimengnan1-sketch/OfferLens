/**
 * Netlify Functions 2.0 入口：把平台的 Request/Response 适配成 server.js 使用的 Node req/res，
 * 复用完全相同的业务逻辑（离线规则引擎 / 在线模型 / 校验 / 错误处理）。
 *
 * 公开演示版安全策略：不透传浏览器携带的 LLM 配置请求头，在线模型模式只在本地运行时可用，
 * 避免公开实例被当作任意 Base URL 的转发代理（SSRF / 额度盗用）。
 */
import { Readable } from 'node:stream';
import { handleRequest } from '../../server.js';

const BLOCKED_HEADERS = new Set(['x-llm-key', 'x-llm-base-url', 'x-llm-model']);

class MockResponse {
  constructor(resolve) {
    this.resolve = resolve;
    this.headersSent = false;
    this.statusCode = 200;
    this.headers = {};
    this.chunks = [];
    this.finished = false;
  }

  writeHead(status, headers = {}) {
    this.statusCode = status;
    for (const [key, value] of Object.entries(headers)) {
      this.headers[key] = String(value);
    }
    this.headersSent = true;
    return this;
  }

  setHeader(name, value) {
    this.headers[name] = String(value);
    return this;
  }

  getHeader(name) {
    return this.headers[name];
  }

  end(chunk) {
    if (this.finished) return;
    this.finished = true;
    if (chunk !== undefined && chunk !== null) {
      this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    this.resolve(new Response(Buffer.concat(this.chunks), {
      status: this.statusCode,
      headers: this.headers,
    }));
  }
}

async function toNodeRequest(request) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const body = hasBody ? Buffer.from(await request.arrayBuffer()) : Buffer.alloc(0);

  const stream = Readable.from(body.length ? [body] : []);
  stream.method = method;
  stream.url = `${url.pathname}${url.search}`;
  stream.headers = {};
  for (const [key, value] of request.headers.entries()) {
    if (!BLOCKED_HEADERS.has(key.toLowerCase())) stream.headers[key.toLowerCase()] = value;
  }
  return { stream, pathname: url.pathname };
}

function withDemoFlag(response, pathname) {
  if (pathname !== '/api/health' || response.status !== 200) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return response
    .clone()
    .json()
    .then((data) => Response.json({ ...data, demoMode: true, llmConfigured: false }, {
      status: 200,
      headers,
    }))
    .catch(() => response);
}

export default async (request) => {
  const { stream, pathname } = await toNodeRequest(request);
  if (!pathname.startsWith('/api/')) {
    return Response.json({ error: { code: 'not-found', message: '页面不存在' } }, { status: 404 });
  }

  const response = await new Promise((resolve) => {
    const res = new MockResponse(resolve);
    handleRequest(stream, res).catch((error) => {
      if (res.finished) return;
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { code: 'error', message: '服务器内部错误' } }));
    });
  });

  return withDemoFlag(response, pathname);
};

export const config = {
  path: '/api/*',
};
