const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('museAPI', {
  getInitialState: () => ipcRenderer.invoke('get-initial-state'),
  switchAccount: (accountId) => ipcRenderer.invoke('switch-account', accountId),
  launchAllAccounts: () => ipcRenderer.invoke('launch-all-accounts'),
  addAccount: (payload) => ipcRenderer.invoke('add-account', payload),
  updateAccount: (payload) => ipcRenderer.invoke('update-account', payload),
  deleteAccount: (accountId) => ipcRenderer.invoke('delete-account', accountId),
  stopAccount: (accountId) => ipcRenderer.invoke('stop-account', accountId),
  clearAccountSession: (accountId) => ipcRenderer.invoke('clear-account-session', accountId),
  openPopout: (accountId) => ipcRenderer.invoke('open-popout', accountId),
  navAction: (action, value) => ipcRenderer.invoke('nav-action', { action, value }),
  setOverlayActive: (active) => ipcRenderer.invoke('set-overlay-active', active),
  setSidebarWidth: (width) => ipcRenderer.invoke('set-sidebar-width', width),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  exportAccounts: () => ipcRenderer.invoke('export-accounts'),
  importAccounts: () => ipcRenderer.invoke('import-accounts'),

  onNavStateChanged: (cb) => ipcRenderer.on('nav-state-changed', (_e, data) => cb(data)),
  onRunningAccountsChanged: (cb) => ipcRenderer.on('running-accounts-changed', (_e, ids) => cb(ids)),
  onAccountTitleUpdated: (cb) => ipcRenderer.on('account-title-updated', (_e, data) => cb(data)),
  onAccountLoadError: (cb) => ipcRenderer.on('account-load-error', (_e, data) => cb(data)),
  onShortcutTriggered: (cb) => ipcRenderer.on('shortcut-triggered', (_e, data) => cb(data))
});
