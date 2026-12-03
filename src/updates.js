function startUpdates(app, window, Notification) {
  if (!app.isPackaged || process.platform !== 'win32' || app.commandLine.hasSwitch('disable-updates')) return;

  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.disableWebInstaller = true;
  autoUpdater.logger = null;
  autoUpdater.on('error', error => console.warn('Atualização indisponível:', error.code || 'erro de conexão'));
  autoUpdater.on('update-downloaded', ({ version }) => {
    if (Notification.isSupported()) new Notification({
      title: 'Atualização do MinhaFatura pronta',
      body: `A versão ${version} será instalada quando você sair do aplicativo.`,
    }).show();
  });
  window.on('session-end', () => { autoUpdater.autoInstallOnAppQuit = false; });

  const check = async () => {
    try {
      const update = await autoUpdater.checkForUpdates();
      await update?.downloadPromise;
    } catch { /* A falha fica no evento error e o uso local continua disponível. */ }
  };
  const initial = setTimeout(check, 3000);
  const periodic = setInterval(check, 4 * 60 * 60 * 1000);
  app.once('before-quit', () => {
    clearTimeout(initial);
    clearInterval(periodic);
  });
}

module.exports = { startUpdates };
