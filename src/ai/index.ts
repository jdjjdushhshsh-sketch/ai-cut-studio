import { HttpAiProvider } from './httpProvider';
import { localRulesProvider } from './localRulesProvider';
import type { AiEditProvider } from './types';

/**
 * Provider 工厂：默认使用本地规则方案；设置 VITE_AI_PROVIDER_URL 后
 * 自动切换到外部 HTTP AI 服务（协议见 docs/AI_PROVIDER.md）。
 */
export function resolveAiProvider(): AiEditProvider {
  const remoteUrl = (import.meta.env.VITE_AI_PROVIDER_URL ?? '').trim();
  if (remoteUrl) return new HttpAiProvider(remoteUrl);
  return localRulesProvider;
}

export { localRulesProvider, HttpAiProvider };
export * from './types';
export * from './catalog';
export * from './planUtils';