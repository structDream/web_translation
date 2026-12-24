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

// Chrome builds without local.setAccessLevel expose storage.local to content scripts.
// Keep opt-in persistent secrets in the extension origin's IndexedDB on these builds.
function privateCredential(operation, value) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('web-translation', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('secrets');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('secrets', operation === 'get' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('secrets');
        const action = operation === 'put' ? store.put(value, 'key') : store[operation]('key');
        tx.oncomplete = () => resolve(action.result);
        tx.onabort = () => reject(tx.error ?? Error('本机密钥存储操作已取消。'));
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export async function loadConfig(storage) {
  const [local, session] = await Promise.all([
    storage.local.get(['settings', 'credential']),
    storage.session.get('credential')
  ]);
  const settings = normalize(local.settings);
  const inDatabase = Boolean(local.credential?.inDatabase);
  let persisted = local.credential;
  if (inDatabase) {
    const entry = await privateCredential('get');
    persisted = entry?.revision === local.credential.revision ? entry : null;
  }
  const remember = persisted?.endpoint === settings.endpoint;
  const secret = remember ? persisted : session.credential;
  const apiKey = secret?.endpoint === settings.endpoint ? secret.apiKey : '';
  return { ...settings, remember, apiKey, inDatabase, revision:apiKey ? secret.revision : '' };
}

export async function saveConfig(storage, input, apiKey, remember = false, expectedRevision) {
  const settings = normalize(input);
  const previous = await loadConfig(storage);
  if (expectedRevision !== undefined && previous.revision !== expectedRevision) {
    throw new DOMException('密钥已在其他设置页更新。', 'InvalidStateError');
  }
  const key = apiKey.trim() || (previous.endpoint === settings.endpoint ? previous.apiKey : '');
  const credential = key ? { endpoint:settings.endpoint, apiKey:key, revision:crypto.randomUUID() } : null;
  let persistent = remember ? credential : null;
  if (typeof storage.local.setAccessLevel === 'function') {
    await storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  } else if (persistent) {
    await privateCredential('put', credential);
    persistent = {inDatabase:true, revision:credential.revision};
  }
  // Keep the marker until the database confirms deletion, so failures can be retried.
  if (previous.inDatabase && !persistent?.inDatabase) await privateCredential('delete');
  await storage.session.remove('credential');
  await storage.local.set({settings, credential:persistent});
  if (!remember && credential) await storage.session.set({ credential });
}

export async function clearKey(storage) {
  if (globalThis.indexedDB) await privateCredential('delete');
  await Promise.all([storage.session.remove('credential'), storage.local.remove('credential')]);
}
