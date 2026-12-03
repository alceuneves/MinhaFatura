function backupDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function backupSize(value) {
  if (!Number.isFinite(value)) return '';
  return new Intl.NumberFormat('pt-BR', { style: 'unit', unit: 'megabyte', maximumFractionDigits: 2 }).format(value / (1024 * 1024));
}

function renderDrive(setup = false) {
  const markup = `<div class="drive-page">
    <section class="panel" aria-labelledby="drive-account-title">
      <h2 id="drive-account-title">Conta e pasta</h2>
      <div id="drive-account"></div>
      <details id="drive-help">
        <summary>Configurar o Google pela primeira vez</summary>
        <ol>
          <li>No Google Cloud, crie um projeto e ative <strong>Google Drive API</strong> e <strong>Google Picker API</strong>.</li>
          <li>Configure a tela de consentimento. Se o aplicativo estiver em teste, adicione sua conta Google como usuário de teste.</li>
          <li>Crie um cliente OAuth do tipo <strong>Aplicativo para computador</strong> e baixe o JSON. Importe esse mesmo arquivo em cada PC.</li>
        </ol>
        <button type="button" data-drive="help">Abrir Google Cloud</button>
      </details>
      <p id="drive-status" role="status" class="small"></p>
      <button type="button" id="drive-cancel-browser" hidden>Cancelar operação no navegador</button>
    </section>
    <section class="panel" id="drive-files" aria-labelledby="drive-files-title" hidden>
      <h2 id="drive-files-title">Backups no Drive</h2>
      <p class="muted">Cada backup contém o banco e os PDFs, criptografados com uma senha escolhida por você.</p>
      <div class="actions">
        ${setup ? '' : '<button type="button" class="primary" data-drive="save">Salvar backup no Drive</button>'}
        <button type="button" data-drive="list">Atualizar lista</button>
        <button type="button" data-drive="pick">Selecionar arquivo no Google Drive</button>
      </div>
      <div id="drive-list"></div>
    </section>
  </div>`;
  if (setup) {
    app.innerHTML = `<main class="drive-start"><header><button type="button" id="drive-back">← Voltar ao primeiro acesso</button>
      <h1 tabindex="-1">Restaurar backup do Google Drive</h1></header>${markup}</main>`;
    app.querySelector('#drive-back').onclick = () => auth(true);
    app.querySelector('h1').focus();
  } else {
    shell('Backup no Google Drive', markup);
  }
  const page = app.querySelector('.drive-page');
  const message = page.querySelector('#drive-status');
  const files = page.querySelector('#drive-files');
  const account = page.querySelector('#drive-account');
  const list = page.querySelector('#drive-list');
  const cancelBrowser = page.querySelector('#drive-cancel-browser');
  cancelBrowser.onclick = () => call('drive-cancel-google').catch(error => feedback(error.message, true));
  let connection;
  let backups = [];
  let busy = false;

  function feedback(text, failed = false) {
    message.className = `small ${failed ? 'drive-error' : 'drive-success'}`;
    message.textContent = text;
  }

  function controls() {
    for (const button of page.querySelectorAll('[data-drive]')) {
      const unavailable = ['save', 'list'].includes(button.dataset.drive) && !connection?.folder;
      button.setAttribute('aria-disabled', String(busy || unavailable));
    }
  }

  function renderFiles() {
    list.innerHTML = backups.length ? `<ul class="drive-list">${backups.map(file => `<li class="drive-archive">
      <div><strong>${e(file.name)}</strong><small>${e([backupDate(file.createdTime), backupSize(file.size)].filter(Boolean).join(' · '))}</small></div>
      <button type="button" data-drive="restore" data-id="${e(file.id)}" aria-label="Restaurar ${e(file.name)}">Restaurar</button>
    </li>`).join('')}</ul>` : `<p class="muted">${connection?.folder ? 'Nenhum backup listado nesta pasta.' :
      'Selecione uma pasta para listar ou salvar backups. Também é possível selecionar um arquivo pelo Google.'}</p>`;
    controls();
  }

  function renderAccount(next) {
    if (next.canceled) return;
    connection = next;
    if (next.problem) {
      account.innerHTML = `<p>${e(next.problem)}</p><button type="button" data-drive="reset">Remover configuração deste PC</button>`;
    } else {
      const owner = next.user?.emailAddress || next.user?.displayName;
      account.innerHTML = `<p>${owner ? `Conta Google <strong>${e(owner)}</strong>` : 'Vincule uma conta Google para usar os backups.'}</p>
        ${next.user ? `<p class="muted">${next.folder ? `Pasta selecionada · ${e(next.folder.name)}` : 'Escolha uma pasta para salvar e consultar backups.'}</p>` : ''}
        <div class="actions">
          ${next.user && !next.expired ? '<button type="button" class="primary" data-drive="folder">Escolher pasta no Drive</button>' :
            next.configured ? '<button type="button" class="primary" data-drive="connect">Conectar conta Google</button>' : ''}
          ${next.user ? '<button type="button" data-drive="disconnect">Desvincular neste PC</button>' :
            `<button type="button" data-drive="configure">${next.configured ? 'Trocar JSON do cliente OAuth' : 'Importar JSON do cliente OAuth'}</button>`}
        </div>`;
    }
    files.hidden = !next.user || next.expired;
    page.querySelector('#drive-help').open ||= !next.configured && !next.problem;
    renderFiles();
  }

  async function run(button, waitText, action, browser = false) {
    if (busy) return;
    busy = true;
    controls();
    cancelBrowser.hidden = !browser;
    feedback(waitText);
    try { await action(); }
    catch (error) {
      if (page.isConnected) {
        let latest;
        try { latest = await call('drive-status'); } catch { /* O acesso local pode ter mudado. */ }
        if (latest?.expired) renderAccount(latest);
        feedback(error.message, true);
      }
    } finally {
      busy = false;
      if (document.activeElement === cancelBrowser) button?.focus();
      cancelBrowser.hidden = true;
      controls();
      if (button && !button.isConnected && !modal.open && page.isConnected) {
        (account.querySelector('button') || page.querySelector('[data-drive="list"]'))?.focus();
      }
    }
  }

  async function loadFiles() {
    backups = connection?.folder ? await call('drive-list') : [];
    renderFiles();
  }

  function archiveDialog(file = null) {
    const restore = Boolean(file);
    showModal(`<h3>${restore ? 'Restaurar backup' : 'Salvar backup no Drive'}</h3>
      <form id="drive-archive-form" method="post" aria-labelledby="modal-title">
        ${restore ? `<p>${e(file.name)}</p><p>${setup ? 'Após restaurar, entre com o login do MinhaFatura usado no outro PC.' :
          'A cópia selecionada vai substituir os dados locais. O banco atual será guardado na pasta de recuperação deste PC.'}</p>` :
          '<p>Crie uma senha para proteger esta cópia. Você precisará dela ao restaurar em outro computador.</p>'}
        <label for="drive-passphrase">Senha do backup</label>
        <input type="password" id="drive-passphrase" name="passphrase" autocomplete="${restore ? 'current-password' : 'new-password'}"
          minlength="12" maxlength="256" required aria-describedby="drive-passphrase-hint drive-archive-status" ${restore ? '' : 'autofocus'}>
        <p id="drive-passphrase-hint" class="small muted">A senha do backup precisa ter pelo menos 12 caracteres.</p>
        ${restore ? '' : '<label for="drive-repeat">Repita a senha</label><input type="password" id="drive-repeat" name="repeat" autocomplete="new-password" minlength="12" maxlength="256" required>'}
        ${restore && !setup ? '<label class="check"><input type="checkbox" name="confirmed" required> Confirmo a substituição dos dados locais por este backup</label>' : ''}
        <progress class="drive-progress" aria-label="Transferência do backup" hidden></progress>
        <p id="drive-archive-status" class="small" role="status"></p>
        <div class="actions"><button type="button" data-cancel ${restore ? 'autofocus' : ''}>Cancelar</button>
          <button type="submit" class="primary">${restore ? 'Restaurar este backup' : 'Criptografar e salvar'}</button></div>
      </form>`);
    const form = body.querySelector('#drive-archive-form');
    const status = form.querySelector('#drive-archive-status');
    const progress = form.querySelector('progress');
    const closeButton = modal.querySelector('.close');
    const confirmButton = form.querySelector('[type="submit"]');
    const cancelButton = form.querySelector('[data-cancel]');
    const blockCancel = event => event.preventDefault();
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      const { passphrase, repeat } = Object.fromEntries(new FormData(form));
      if (!restore && passphrase !== repeat) {
        status.className = 'small drive-error';
        status.textContent = 'As duas senhas precisam ser iguais.';
        form.querySelector('#drive-repeat').focus();
        return;
      }
      busy = true;
      controls();
      closeButton.disabled = cancelButton.disabled = true;
      confirmButton.setAttribute('aria-disabled', 'true');
      modal.addEventListener('cancel', blockCancel);
      progress.hidden = false;
      status.className = 'small muted';
      status.textContent = restore ? 'Baixando e verificando o backup…' : 'Criptografando e enviando o backup…';
      try {
        const result = restore ? await call('drive-restore', { id: file.id, passphrase, confirmed: true }) :
          await call('drive-save', { passphrase });
        close();
        if (restore) {
          state = { view: 'faturas', overview: null, invoice: null, preview: null };
          auth(false, 'Backup restaurado. Entre com o login do MinhaFatura salvo nessa cópia.');
          app.querySelector('#auth-login').focus();
        } else {
          if (result.id) backups = [result, ...backups.filter(item => item.id !== result.id)];
          renderFiles();
          feedback(`Backup salvo no Drive. PDFs incluídos: ${result.pdfs}.`);
        }
      } catch (error) {
        status.className = 'small drive-error';
        status.textContent = error.message;
      } finally {
        busy = false;
        progress.hidden = true;
        closeButton.disabled = cancelButton.disabled = false;
        confirmButton.removeAttribute('aria-disabled');
        modal.removeEventListener('cancel', blockCancel);
        controls();
      }
    };
  }

  page.onclick = event => {
    const button = event.target.closest('[data-drive]');
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    const action = button.dataset.drive;
    if (action === 'help') return run(button, '', () => call('drive-oauth-help'));
    if (action === 'save') return archiveDialog();
    if (action === 'restore') {
      const file = backups.find(backup => backup.id === button.dataset.id);
      if (file) archiveDialog(file);
      return;
    }
    if (action === 'list') return run(button, 'Consultando os backups…', async () => { await loadFiles(); feedback('Lista atualizada.'); });
    if (action === 'pick') return run(button, 'Selecione o backup no navegador e volte ao MinhaFatura.', async () => {
      const file = await call('drive-pick-backup');
      feedback('');
      if (page.isConnected) archiveDialog(file);
    }, true);
    const commands = { configure: 'drive-import-client', connect: 'drive-connect', folder: 'drive-folder',
      reset: 'drive-disconnect', disconnect: 'drive-disconnect' };
    const inBrowser = ['connect', 'folder'].includes(action);
    run(button, inBrowser ? 'Conclua a operação no navegador e volte ao MinhaFatura.' : '', async () => {
      const next = await call(commands[action], { forgetClient: action === 'reset' });
      if (next.canceled) return;
      if (next.folder?.id !== connection?.folder?.id) backups = [];
      renderAccount(next);
      await loadFiles();
      feedback(action === 'configure' ? 'Cliente OAuth importado.' : 'Configuração atualizada.');
    }, inBrowser);
  };
  return run(null, '', async () => { renderAccount(await call('drive-status')); await loadFiles(); });
}
