const { contextBridge, ipcRenderer } = require('electron');
const methods=['setup-status','setup','login','logout','overview','person-save','card-save','pdf-pick','invoice-import','invoice-get','entry-save','entry-add','entry-toggle','split-save'];
methods.push('invoice-review', 'invoice-pdf', 'invoice-close', 'invoice-reopen', 'suggestion-decide',
  'installments-authorize',
  'memory-list', 'memory-status', 'memory-edit', 'memory-permanent', 'companies-list', 'company-save', 'company-link', 'company-unlink',
  'invoice-report', 'invoice-export', 'report-image', 'company-categories', 'category-create', 'invoice-rename',
  'drive-status', 'drive-import-client', 'drive-connect', 'drive-folder', 'drive-pick-backup', 'drive-disconnect',
  'drive-list', 'drive-save', 'drive-restore', 'drive-oauth-help', 'drive-cancel-google');
contextBridge.exposeInMainWorld('api',Object.fromEntries(methods.map(name=>[name,(payload)=>ipcRenderer.invoke(name,payload)])));
