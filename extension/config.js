export const defaults = Object.freeze({
  endpoint: 'https://api.openai.com/v1/responses',
  model: 'gpt-6.3-astra',
  language: '简体中文'
});

export function normalize(settings = {}) {
  const input = { ...defaults, ...settings };
  const model = input.model.trim();
  const language = input.language.trim();
  if (!model || model.length > 150 || /[\r\n]/.test(model)) throw Error('请填写模型名。');
  if (!language || language.length > 80 || /[\r\n]/.test(language)) throw Error('请填写目标语言。');
  const address = input.endpoint.trim();
  const url = URL.parse(address);
  const loopback = url?.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (!url || (!loopback && url.protocol !== 'https:') || url.username || url.password ||
      /[?#\s\\*]/.test(address) || url.hostname.includes('*')) {
    throw Error('请填写完整的 HTTPS 接口地址，不含凭据、参数或片段。本机可用 HTTP。');
  }
  return { endpoint: url.href, model, language };
}

export function originPermission(endpoint) {
  const { protocol, hostname } = new URL(endpoint);
  return protocol + '//' + hostname + '/*';
}

export async function loadConfig(storage) {
  const [local, session] = await Promise.all([
    storage.local.get(['settings', 'credential']),
    storage.session.get('credential')
  ]);
  const settings = normalize(local.settings);
  const remember = local.credential?.endpoint === settings.endpoint;
  const secret = remember ? local.credential : session.credential;
  const apiKey = secret?.endpoint === settings.endpoint ? secret.apiKey : '';
  return { ...settings, remember, apiKey, revision:apiKey ? secret.revision : '' };
}

export async function saveConfig(storage, input, apiKey, remember = false, expectedRevision) {
  const settings = normalize(input);
  const previous = await loadConfig(storage);
  if (expectedRevision !== undefined && previous.revision !== expectedRevision) {
    throw new DOMException('密钥已在其他设置页更新。', 'InvalidStateError');
  }
  const key = apiKey.trim() || (previous.endpoint === settings.endpoint ? previous.apiKey : '');
  const credential = key ? { endpoint:settings.endpoint, apiKey:key, revision:crypto.randomUUID() } : null;
  await storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await storage.session.remove('credential');
  await storage.local.set({ settings, credential: remember ? credential : null });
  if (!remember && credential) await storage.session.set({ credential });
}

export async function clearKey(storage) {
  await Promise.all([storage.session.remove('credential'), storage.local.remove('credential')]);
}
