import { clearKey, loadConfig, normalize, originPermission, saveConfig } from './config.js';

const field = id => document.getElementById(id);
const form = document.querySelector('form');
const endpoint = field('endpoint');
const key = field('key');
const remember = field('remember');
const save = field('save');
const clear = field('clear');
let savedEndpoint = '';
let savedKey = false;
let revision;

function status(text = '翻译内容会发送至所填接口，费用由服务商收取。', state = '') {
  field('status').textContent = text;
  field('status').dataset.state = state;
}

function retention() {
  field('retention').textContent = remember.checked
    ? '保存在本机扩展存储中，未额外加密。'
    : '仅本次浏览器会话有效，退出后需重新填写。';
}

function keyHint() {
  const same = URL.parse(endpoint.value)?.href === savedEndpoint;
  key.placeholder = savedKey && same ? '已保存，留空沿用当前密钥' : '填写自己的 API Key';
  clear.hidden = !savedKey;
  retention();
}

async function refresh() {
  const config = await loadConfig(chrome.storage);
  savedEndpoint = config.endpoint;
  revision = config.revision;
  savedKey = Boolean(config.apiKey);
  for (const name of ['endpoint','model','language']) field(name).value = config[name];
  key.value = '';
  remember.checked = config.remember;
  keyHint();
  save.disabled = false;
}

remember.addEventListener('change', retention);
form.addEventListener('input', () => status());
endpoint.addEventListener('input', () => {
  key.value = '';
  if (URL.parse(endpoint.value)?.href !== savedEndpoint) {
    remember.checked = false;
    status('更换接口后需重新填写密钥，请确认地址可信。');
  }
  keyHint();
});

clear.addEventListener('click', async () => {
  try {
    await clearKey(chrome.storage);
    revision = '';
    key.value = '';
    savedKey = remember.checked = false;
    keyHint();
    status('已清除本机和本次会话中的密钥。','saved');
  } catch {
    status('清除失败，请重新打开设置后重试。','error');
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  let settings;
  try {
    settings = normalize({endpoint:endpoint.value,model:field('model').value,language:field('language').value});
  } catch (error) {
    status(error.message,'error');
    return;
  }
  const secret = key.value.trim();
  const persist = remember.checked;
  if (!secret && !(savedKey && settings.endpoint === savedEndpoint)) {
    status('请填写该接口的 API 密钥。','error');
    key.focus();
    return;
  }
  save.disabled = true;
  try {
    const granted = await chrome.permissions.request({origins:[originPermission(settings.endpoint)]});
    if (!granted) {
      status('接口未授权，已保留之前的设置。','error');
      return;
    }
    await saveConfig(chrome.storage, settings, secret, persist, revision);
    await refresh();
    status('已保存。在网页上右键即可翻译。','saved');
  } catch (error) {
    if (error.name === 'InvalidStateError') {
      await refresh();
      status('密钥已在其他窗口更新，请核对后重新保存。','error');
    } else status('保存失败，请检查接口地址和访问授权。','error');
  } finally {
    save.disabled = false;
  }
});

status();
refresh().catch(() => status('读取设置失败，请重新加载扩展。','error'));
