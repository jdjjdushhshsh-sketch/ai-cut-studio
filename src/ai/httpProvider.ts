import { sanitizeAiEditPlan } from './planUtils';
import type { AiEditContext, AiEditPlan, AiEditProvider, AiEditRequest } from './types';

/**
 * 可选的真实 AI 服务 Provider：把同一份请求 POST 给用户自己的后端，
 * 不在此处伪造任何“已接入大模型”的效果。返回结构必须通过运行时校验。
 */
export class HttpAiProvider implements AiEditProvider {
  readonly id = 'http-ai';
  readonly label = '外部 AI 剪辑服务';
  readonly engine = 'remote-ai' as const;

  constructor(private readonly baseUrl: string) {}

  async generatePlan(request: AiEditRequest, context: AiEditContext): Promise<AiEditPlan> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, '')}/edit-plan`;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 60000);
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request, context }),
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error('AI 服务请求超时（60 秒），请稍后重试或切换回本地规则方案');
      }
      throw new Error('无法连接 AI 服务，请检查 VITE_AI_PROVIDER_URL 或网络后重试');
    } finally {
      window.clearTimeout(timer);
    }

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const data = (await response.json()) as { error?: unknown; message?: unknown };
        const message = typeof data.error === 'string' ? data.error : typeof data.message === 'string' ? data.message : '';
        if (message) detail = `${detail}：${message}`;
      } catch {
        /* 保留 HTTP 状态码 */
      }
      throw new Error(`AI 服务返回错误（${detail}）`);
    }

    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new Error('AI 服务返回的不是合法 JSON，无法生成方案');
    }

    return sanitizeAiEditPlan(raw, context, {
      providerId: this.id,
      providerLabel: this.label,
      engine: this.engine,
      fallbackAspectRatio: context.aspectRatio,
      targetDuration: request.targetDuration,
    });
  }
}