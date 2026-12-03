const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { maxArchive } = require('./backup');

const scope = 'https://www.googleapis.com/auth/drive.file';
const api = 'https://www.googleapis.com/drive/v3';
const folderMime = 'application/vnd.google-apps.folder';
const backupMime = 'application/octet-stream';
const fields = 'id,name,mimeType,trashed,createdTime,size,parents,driveId,appProperties,capabilities(canAddChildren,canDownload)';
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,180}$/.test(id);
const endpoint = (base, params) => `${base}?${new URLSearchParams(params)}`;
const canceled = () => Error('Seleção do Google cancelada.');

function readOAuthClient(filename) {
  try {
    if (fs.statSync(filename).size > 32768) throw Error();
    const { installed } = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(installed?.client_id ?? '') ||
        typeof installed.client_secret !== 'string' || !installed.client_secret || installed.client_secret.length > 256) throw Error();
    return { client_id: installed.client_id, client_secret: installed.client_secret };
  } catch {
    throw Error('Selecione o JSON de um cliente OAuth do tipo Aplicativo para computador, baixado no Google Cloud.');
  }
}

async function browserGrant(client, openExternal, picker, email, signal) {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const state = crypto.randomBytes(32).toString('base64url');
  const callback = '/google';
  let redirect;
  let settle;
  const response = new Promise(resolve => { settle = resolve; });
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' || req.headers.host !== redirect?.split('/')[2] || !req.url.startsWith(`${callback}?`)) {
      res.writeHead(404).end();
      return;
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.searchParams.get('state') !== state) {
      res.writeHead(404).end();
      return;
    }
    const code = url.searchParams.get('code');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer', Connection: 'close' });
    res.once('finish', () => settle(code ? { code, picked: url.searchParams.get('picked_file_ids') } : null));
    res.end('Volte ao MinhaFatura para ver o resultado. Você pode fechar esta aba.');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  redirect = `http://127.0.0.1:${server.address().port}${callback}`;
  const timer = setTimeout(() => settle(null), 5 * 60 * 1000);
  const abort = () => settle(null);
  signal.addEventListener('abort', abort, { once: true });
  const params = {
    client_id: client.client_id, redirect_uri: redirect, response_type: 'code', scope, state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    access_type: 'offline', prompt: picker ? 'consent' : 'consent select_account',
  };
  if (picker) Object.assign(params, {
    trigger_onepick: 'true', allow_folder_selection: picker === 'folder' ? 'true' : 'false',
    mimetypes: picker === 'folder' ? folderMime : backupMime,
  });
  if (email) params.login_hint = email;
  try {
    if (signal.aborted) throw canceled();
    await openExternal(endpoint('https://accounts.google.com/o/oauth2/v2/auth', params));
    const result = await response;
    if (!result) throw canceled();
    const picked = picker ? result.picked : null;
    if (picker && !validId(picked)) throw canceled();
    return { picked, exchange: { code: result.code, redirect_uri: redirect, code_verifier: verifier, grant_type: 'authorization_code' } };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    server.close();
    server.closeAllConnections();
  }
}

function createGoogleDrive({ profile, safeStorage, openExternal, fetcher = (...args) => fetch(...args) }) {
  const configFile = path.join(profile, 'google-drive.bin');
  let access;
  let saved;
  let expired = false;
  let browserFlow;

  function storageReady() {
    return safeStorage?.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  }

  function config() {
    if (saved) return saved;
    if (!fs.existsSync(configFile)) return {};
    if (!storageReady()) throw Error('O armazenamento protegido do sistema está indisponível.');
    try {
      saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(configFile)));
      return saved;
    } catch {
      throw Error('A conexão do Drive pertence a outro perfil do Windows ou está danificada. Desvincule neste PC e conecte novamente.');
    }
  }

  function persist(data) {
    if (!storageReady()) throw Error('O armazenamento protegido do sistema está indisponível.');
    const name = `${configFile}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(name, safeStorage.encryptString(JSON.stringify(data)), { flag: 'wx', flush: true });
      fs.renameSync(name, configFile);
    } finally {
      try { fs.unlinkSync(name); } catch { /* O arquivo temporário já pode ter sido movido. */ }
    }
    saved = data;
  }

  function status() {
    try {
      const { client, user, folder } = config();
      return { configured: Boolean(client), user, folder, expired };
    } catch (error) {
      return { problem: error.message };
    }
  }

  async function request(url, options = {}, timeout = 30000) {
    try {
      return await fetcher(url, { ...options, signal: AbortSignal.timeout(timeout), redirect: 'error' });
    } catch {
      throw Error('Não foi possível comunicar com o Google. Verifique a conexão e tente novamente.');
    }
  }

  async function tokens(client, parameters) {
    const response = await request('https://oauth2.googleapis.com/token', {
      method: 'POST', body: new URLSearchParams({ ...client, ...parameters }),
    });
    const result = await response.json().catch(() => ({}));
    if (result.error === 'invalid_grant' && parameters.grant_type === 'refresh_token') {
      expired = true;
      throw Error('A autorização do Drive expirou. Use Conectar conta Google novamente.');
    }
    if (!response.ok || typeof result.access_token !== 'string' || (result.scope && !result.scope.split(' ').includes(scope))) {
      throw Error('O Google não autorizou o acesso. Confira o cliente OAuth e a configuração do projeto.');
    }
    return result;
  }

  function setAccess(token) {
    access = { token: token.access_token, expires: Date.now() + (Number(token.expires_in) || 3600) * 1000 };
    expired = false;
  }

  async function accessToken() {
    const { client, refreshToken } = config();
    if (!refreshToken) throw Error('Conecte a conta Google antes de usar o Drive.');
    if (!access || access.expires < Date.now() + 60000) {
      const token = await tokens(client, { grant_type: 'refresh_token', refresh_token: refreshToken });
      if (token.refresh_token) persist({ ...config(), refreshToken: token.refresh_token });
      setAccess(token);
    }
    return access.token;
  }

  async function drive(url, options = {}, token, timeout) {
    const bearer = token ?? await accessToken();
    const response = await request(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${bearer}` } }, timeout);
    if (response.ok) return response;
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) {
      if (!token) access = null;
      throw Error('O Google recusou a autorização. Tente novamente ou reconecte a conta.');
    }
    if (response.status === 403) throw Error('A conta não tem permissão para esta operação ou a API do Drive está desativada.');
    if (response.status === 404) throw Error('O item não está acessível. Selecione-o novamente no Google Drive.');
    throw Error(`O Google Drive não concluiu a operação (HTTP ${response.status}).`);
  }

  async function getFile(id, token) {
    if (!validId(id)) throw Error('Selecione um item válido do Drive.');
    return (await drive(endpoint(`${api}/files/${id}`, { fields, supportsAllDrives: 'true' }), {}, token)).json();
  }

  async function authorize(picker, assertSession) {
    const previous = config();
    if (!previous.client) throw Error('Importe o JSON do cliente OAuth primeiro.');
    if (!storageReady()) throw Error('O armazenamento protegido do sistema está indisponível.');
    if (picker && !previous.user) throw Error('Conecte a conta Google primeiro.');
    const controller = new AbortController();
    browserFlow = controller;
    let grant;
    try {
      grant = await browserGrant(previous.client, openExternal, picker, picker ? previous.user.emailAddress : null, controller.signal);
    } finally {
      browserFlow = null;
    }
    const { picked, exchange } = grant;
    const token = await tokens(previous.client, exchange);
    const { user } = await (await drive(endpoint(`${api}/about`, { fields: 'user(displayName,emailAddress,permissionId)' }), {}, token.access_token)).json();
    if (!user?.permissionId) throw Error('Não foi possível identificar a conta Google.');
    const sameAccount = previous.user?.permissionId === user.permissionId;
    if (picker && !sameAccount) throw Error('Selecione o item usando a mesma conta Google vinculada ao MinhaFatura.');
    const refreshToken = token.refresh_token || (sameAccount && previous.refreshToken);
    if (!refreshToken) throw Error('O Google não concedeu acesso contínuo. Conecte a conta novamente e confirme a autorização.');
    const selected = picked ? await getFile(picked, token.access_token) : null;
    if (picker === 'folder' && (selected.mimeType !== folderMime || selected.trashed)) throw Error('Selecione uma pasta do Drive.');
    if (picker === 'backup') assertBackup(selected);
    assertSession();
    const folder = picker === 'folder' ? { id: selected.id, name: selected.name } : sameAccount ? previous.folder : undefined;
    persist({ client: previous.client, user, refreshToken, folder });
    setAccess(token);
    return selected;
  }

  function assertBackup(file) {
    if (file.trashed || file.mimeType !== backupMime || file.appProperties?.minhafatura !== 'backup-v1' ||
        !Number.isSafeInteger(Number(file.size)) || Number(file.size) <= 0 || Number(file.size) > maxArchive) {
      throw Error('Selecione um backup válido criado pelo MinhaFatura nesta configuração do Google.');
    }
  }

  const publicBackup = file => ({ id: file.id, name: file.name, createdTime: file.createdTime, size: Number(file.size) });

  async function list() {
    const { folder } = config();
    if (!folder) throw Error('Escolha uma pasta do Drive primeiro.');
    const selected = await getFile(folder.id);
    const params = { q: `'${selected.id}' in parents and trashed = false and appProperties has { key='minhafatura' and value='backup-v1' }`,
      fields: `nextPageToken,files(${fields})`, orderBy: 'createdTime desc', pageSize: '100', supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true' };
    if (selected.driveId) Object.assign(params, { corpora: 'drive', driveId: selected.driveId });
    const files = [];
    do {
      const page = await (await drive(endpoint(`${api}/files`, params))).json();
      files.push(...(page.files ?? []).map(publicBackup));
      if (!page.nextPageToken) return files;
      params.pageToken = page.nextPageToken;
    } while (true);
  }

  async function upload(filename, size, assertSession) {
    const { folder } = config();
    if (!folder) throw Error('Escolha uma pasta do Drive primeiro.');
    const selected = await getFile(folder.id);
    if (selected.trashed || !selected.capabilities?.canAddChildren) throw Error('A pasta escolhida está indisponível para gravação.');
    const name = `MinhaFatura-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.mfb`;
    const metadata = { name, mimeType: backupMime, parents: [folder.id], appProperties: { minhafatura: 'backup-v1' } };
    assertSession();
    const created = await drive(endpoint('https://www.googleapis.com/upload/drive/v3/files', {
      uploadType: 'resumable', supportsAllDrives: 'true', fields,
    }), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': backupMime,
      'X-Upload-Content-Length': String(size) }, body: JSON.stringify(metadata) });
    const location = created.headers.get('location');
    await created.body?.cancel().catch(() => {});
    const target = location && new URL(location);
    if (!target || !['https://www.googleapis.com', 'https://upload.googleapis.com', 'https://content.googleapis.com'].includes(target.origin) ||
        target.username || target.password || !target.pathname.startsWith('/upload/drive/')) {
      throw Error('O Google Drive retornou um endereço de envio inesperado.');
    }
    assertSession();
    const body = fs.createReadStream(filename);
    try {
      const result = await drive(target.href, { method: 'PUT', headers: { 'Content-Length': String(size), 'Content-Type': backupMime },
        body, duplex: 'half' }, undefined, 60 * 60 * 1000);
      const file = await result.json();
      assertBackup(file);
      if (Number(file.size) !== size) throw Error('O Drive informou um tamanho diferente para o backup enviado.');
      return publicBackup(file);
    } finally {
      body.destroy();
    }
  }

  async function download(id, filename) {
    const selected = await getFile(id);
    assertBackup(selected);
    if (selected.capabilities?.canDownload === false) throw Error('A conta Google não pode baixar este backup.');
    const response = await drive(endpoint(`${api}/files/${id}`, { alt: 'media', supportsAllDrives: 'true' }), {}, undefined, 60 * 60 * 1000);
    let bytes = 0;
    const size = Number(selected.size);
    await pipeline(response.body, new Transform({ transform(chunk, _, done) {
      bytes += chunk.length;
      done(bytes > size ? Error('O download excedeu o tamanho esperado do backup.') : null, chunk);
    } }), fs.createWriteStream(filename, { flags: 'wx' }));
    if (bytes !== size) throw Error('O download do backup está incompleto.');
  }

  return {
    status,
    importClient(filename) {
      const client = readOAuthClient(filename);
      let previous;
      try { previous = config(); } catch { previous = {}; }
      const same = previous.client?.client_id === client.client_id;
      persist({ ...(same ? previous : {}), client });
      access = null;
      expired = false;
    },
    connect: assertSession => authorize(null, assertSession),
    pickFolder: assertSession => authorize('folder', assertSession),
    async pickBackup(assertSession) { return publicBackup(await authorize('backup', assertSession)); },
    cancelBrowser() { browserFlow?.abort(); },
    disconnect() {
      try { const { client } = config(); if (client) { persist({ client }); return; } }
      finally { access = null; expired = false; }
    },
    reset() {
      fs.rmSync(configFile, { force: true });
      saved = {};
      access = null;
      expired = false;
    },
    list, upload, download,
  };
}

module.exports = { createGoogleDrive };
