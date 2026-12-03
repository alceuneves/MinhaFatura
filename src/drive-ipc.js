const path = require('node:path');
const db = require('./db');
const { createGoogleDrive } = require('./google-drive');
const { checkPassphrase, withTemporary, createBackup, restoreBackup } = require('./backup');

function registerDrive({ handle, profile, safeStorage, openExternal, pickClient, getUser, logout }) {
  const drive = createGoogleDrive({ profile, safeStorage, openExternal });
  let busy = false;
  const empty = () => !db.get('SELECT id FROM usuarios LIMIT 1');
  const session = () => {
    const user = getUser();
    if (!user && !empty()) throw Error('Faça login novamente.');
    return () => {
      if (user !== getUser() || (!user && !empty())) throw Error('A sessão mudou. Abra a tela de backup novamente.');
    };
  };
  const operation = handler => async input => {
    const assertSession = session();
    if (busy) throw Error('Aguarde a operação atual do Drive terminar.');
    busy = true;
    try { return await handler(input, assertSession); }
    finally { busy = false; }
  };
  handle('drive-status', () => { session(); return drive.status(); });
  handle('drive-oauth-help', () => { session(); return openExternal('https://console.cloud.google.com/auth/clients'); });
  handle('drive-cancel-google', () => { session(); drive.cancelBrowser(); });
  handle('drive-import-client', operation(async (_, assertSession) => {
    const filename = await pickClient();
    if (!filename) return { canceled: true };
    assertSession();
    drive.importClient(filename);
    return drive.status();
  }));
  handle('drive-connect', operation(async (_, assertSession) => {
    await drive.connect(assertSession);
    return drive.status();
  }));
  handle('drive-folder', operation(async (_, assertSession) => {
    await drive.pickFolder(assertSession);
    return drive.status();
  }));
  handle('drive-pick-backup', operation((_, assertSession) => drive.pickBackup(assertSession)));
  handle('drive-disconnect', operation(input => {
    if (input?.forgetClient === true) drive.reset();
    else drive.disconnect();
    return drive.status();
  }));
  handle('drive-list', operation(() => drive.list()));
  handle('drive-save', operation(({ passphrase }, assertSession) => {
    if (!getUser()) throw Error('Faça login no MinhaFatura para gerar um backup.');
    checkPassphrase(passphrase);
    const { user, folder } = drive.status();
    if (!user || !folder) throw Error('Conecte a conta Google e escolha a pasta do backup.');
    return withTemporary(profile, async staging => {
      const filename = path.join(staging, 'backup.mfb');
      assertSession();
      const { size, pdfs } = await createBackup(profile, filename, passphrase);
      return { ...await drive.upload(filename, size, assertSession), pdfs };
    });
  }));
  handle('drive-restore', operation(({ id, passphrase, confirmed }, assertSession) => {
    if (confirmed !== true) throw Error('Confirme a substituição do banco local.');
    checkPassphrase(passphrase);
    return withTemporary(profile, async staging => {
      const filename = path.join(staging, 'backup.mfb');
      await drive.download(id, filename);
      const result = await restoreBackup(profile, filename, staging, passphrase, assertSession);
      logout();
      return result;
    });
  }));
}

module.exports = { registerDrive };
