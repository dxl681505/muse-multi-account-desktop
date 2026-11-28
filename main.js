const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  ipcMain,
  Menu,
  Tray,
  nativeImage,
  shell,
  dialog
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// ---------- Portable Mode Support ----------
// If a file named "portable.flag" exists next to the executable or project root,
// store all account configs and isolated session data inside ./data
const exeDir = app.isPackaged ? path.dirname(app.getPath('exe')) : __dirname;
const portableFlagPath = path.join(exeDir, 'portable.flag');
if (fs.existsSync(portableFlagPath) || process.argv.includes('--portable')) {
  const portableDataDir = path.join(exeDir, 'data');
  fs.mkdirSync(portableDataDir, { recursive: true });
  app.setPath('userData', portableDataDir);
}

// ---------- Single Instance Lock ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

// ---------- Constants & State ----------
const DEFAULT_MUSE_URL = 'https://www.muse.ai';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const AUTH_DOMAINS = [
  'muse.ai',
  'meta.com',
  'meta.ai',
  'facebook.com',
  'fbcdn.net',
  'instagram.com',
  'accounts.google.com',
  'appleid.apple.com',
  'login.microsoftonline.com',
  'auth.muse.io'
];

let mainWindow = null;
let tray = null;
let isQuitting = false;

let sidebarWidth = 256;
const TOOLBAR_HEIGHT = 48;
let overlayActive = false;

let activeAccountId = null;
const accountViews = new Map(); // accountId -> WebContentsView
const popoutWindows = new Map(); // accountId -> BrowserWindow
const proxyAuthMap = new Map(); // partition -> { username, password }

// ---------- Storage Helpers ----------
function getAccountsFile() {
  return path.join(app.getPath('userData'), 'accounts.json');
}

function getSettingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  const defaults = {
    defaultUrl: DEFAULT_MUSE_URL,
    globalProxy: '',
    minimizeToTray: true,
    userAgent: DEFAULT_USER_AGENT
  };
  try {
    const file = getSettingsFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { ...defaults, ...parsed };
    }
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
  return defaults;
}

function saveSettings(settings) {
  const file = getSettingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2), 'utf8');
}

function loadAccounts() {
  try {
    const file = getAccountsFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.error('Failed to load accounts:', err);
  }
  // Seed two sample slots on first run so users can start logging in immediately
  const initial = [
    {
      id: generateId(),
      name: 'Muse 主账号',
      note: '主力日常使用',
      url: DEFAULT_MUSE_URL,
      proxy: '',
      userAgent: '',
      color: '#6366f1',
      createdAt: Date.now()
    },
    {
      id: generateId(),
      name: 'Muse 备用账号 2',
      note: '备用额度账号',
      url: DEFAULT_MUSE_URL,
      proxy: '',
      userAgent: '',
      color: '#10b981',
      createdAt: Date.now() + 1
    }
  ];
  saveAccounts(initial);
  return initial;
}

function saveAccounts(accounts) {
  const file = getAccountsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(accounts, null, 2), 'utf8');
}

function generateId() {
  return crypto.randomBytes(6).toString('hex');
}

let settings = null;
let accounts = [];

// ---------- Proxy Helpers ----------
function parseProxyString(rawProxy) {
  const trimmed = (rawProxy || '').trim();
  if (!trimmed) return null;
  try {
    // Allow shorthand like 127.0.0.1:7890 -> http://127.0.0.1:7890
    const normalized = /^[a-zA-Z0-9+.-]+:\/\//.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    const parsed = new URL(normalized);
    const protocol = parsed.protocol.replace(':', '').toLowerCase();
    const hostPort = `${parsed.hostname}${parsed.port ? ':' + parsed.port : ''}`;
    const rules = `${protocol}://${hostPort}`;
    const auth =
      parsed.username || parsed.password
        ? {
            username: decodeURIComponent(parsed.username),
            password: decodeURIComponent(parsed.password)
          }
        : null;
    return { proxyRules: rules, auth };
  } catch (err) {
    console.error('Invalid proxy string:', trimmed, err);
    return null;
  }
}

async function applyProxyToSession(ses, partition, accountProxy) {
  const effectiveProxy = (accountProxy || '').trim() || (settings.globalProxy || '').trim();
  const parsed = parseProxyString(effectiveProxy);
  if (parsed) {
    if (parsed.auth) {
      proxyAuthMap.set(partition, parsed.auth);
    } else {
      proxyAuthMap.delete(partition);
    }
    await ses.setProxy({
      proxyRules: parsed.proxyRules,
      proxyBypassRules: 'localhost,127.0.0.1,<local>'
    });
  } else {
    proxyAuthMap.delete(partition);
    await ses.setProxy({ mode: 'system' });
  }
}

// Handle HTTP/SOCKS proxy authentication seamlessly
app.on('login', (event, webContents, _details, authInfo, callback) => {
  if (!authInfo.isProxy) return;
  const ses = webContents.session;
  for (const [partition, creds] of proxyAuthMap.entries()) {
    if (session.fromPartition(partition) === ses) {
      event.preventDefault();
      callback(creds.username, creds.password);
      return;
    }
  }
});

// ---------- Domain Check for OAuth Popups ----------
function isAuthOrAllowedPopup(targetUrl, accountUrl) {
  try {
    const parsed = new URL(targetUrl);
    const host = parsed.hostname.toLowerCase();
    if (AUTH_DOMAINS.some((d) => host === d || host.endsWith('.' + d))) {
      return true;
    }
    if (accountUrl) {
      const accHost = new URL(accountUrl).hostname.toLowerCase();
      if (host === accHost || host.endsWith('.' + accHost)) return true;
    }
  } catch (_) {}
  return false;
}

// ---------- Account View Management ----------
function getPartition(accountId) {
  return `persist:muse_${accountId}`;
}

function notifyRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function computeViewBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || overlayActive) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const { width, height } = mainWindow.getContentBounds();
  const viewWidth = Math.max(0, width - sidebarWidth);
  const viewHeight = Math.max(0, height - TOOLBAR_HEIGHT);
  return {
    x: sidebarWidth,
    y: TOOLBAR_HEIGHT,
    width: viewWidth,
    height: viewHeight
  };
}

function updateActiveViewBounds() {
  if (!activeAccountId) return;
  const view = accountViews.get(activeAccountId);
  if (!view) return;
  view.setBounds(computeViewBounds());
}

async function ensureAccountView(account) {
  if (accountViews.has(account.id)) {
    return accountViews.get(account.id);
  }

  const partition = getPartition(account.id);
  const ses = session.fromPartition(partition);
  const ua = (account.userAgent || '').trim() || settings.userAgent || DEFAULT_USER_AGENT;
  ses.setUserAgent(ua);
  await applyProxyToSession(ses, partition, account.proxy);

  const view = new WebContentsView({
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  });

  const wc = view.webContents;
  wc.setUserAgent(ua);

  // Handle OAuth / Meta / Google login popups inside the SAME isolated partition
  wc.setWindowOpenHandler(({ url }) => {
    if (isAuthOrAllowedPopup(url, account.url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          parent: mainWindow,
          autoHideMenuBar: true,
          title: `${account.name} - 登录验证`,
          webPreferences: {
            partition,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Sync navigation state to toolbar
  const sendNavState = () => {
    if (activeAccountId !== account.id) return;
    notifyRenderer('nav-state-changed', {
      accountId: account.id,
      url: wc.getURL(),
      title: wc.getTitle(),
      canGoBack: wc.canGoBack(),
      canGoForward: wc.canGoForward(),
      isLoading: wc.isLoading(),
      zoomFactor: wc.getZoomFactor()
    });
  };

  // Forward global app shortcuts even when focus is inside the embedded web page
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control || input.shift || input.alt || input.meta) {
      return;
    }
    const key = (input.key || '').toLowerCase();
    if (key >= '1' && key <= '9') {
      event.preventDefault();
      notifyRenderer('shortcut-triggered', { type: 'switch', index: Number(key) - 1 });
    } else if (key === 'n') {
      event.preventDefault();
      notifyRenderer('shortcut-triggered', { type: 'new-account' });
    } else if (key === 'r') {
      event.preventDefault();
      wc.reload();
    }
  });

  wc.on('did-start-loading', sendNavState);
  wc.on('did-stop-loading', sendNavState);
  wc.on('did-navigate', sendNavState);
  wc.on('did-navigate-in-page', sendNavState);
  wc.on('page-title-updated', (_e, title) => {
    notifyRenderer('account-title-updated', { accountId: account.id, title });
    sendNavState();
  });

  wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // Ignore aborted loads
    notifyRenderer('account-load-error', {
      accountId: account.id,
      errorCode,
      errorDescription,
      url: validatedURL
    });
  });

  // Right-click context menu inside web view
  wc.on('context-menu', (_e, params) => {
    const menuItems = [];
    if (params.selectionText) {
      menuItems.push({ role: 'copy', label: '复制' });
    }
    if (params.isEditable) {
      menuItems.push({ role: 'cut', label: '剪切' });
      menuItems.push({ role: 'paste', label: '粘贴' });
      menuItems.push({ role: 'selectAll', label: '全选' });
    }
    if (params.linkURL) {
      menuItems.push({
        label: '在默认浏览器打开链接',
        click: () => shell.openExternal(params.linkURL)
      });
    }
    if (menuItems.length > 0) menuItems.push({ type: 'separator' });
    menuItems.push(
      { label: '刷新页面', click: () => wc.reload() },
      { label: '打开开发者工具', click: () => wc.openDevTools({ mode: 'detach' }) }
    );
    Menu.buildFromTemplate(menuItems).popup({ window: mainWindow });
  });

  accountViews.set(account.id, view);
  const targetUrl = (account.url || '').trim() || settings.defaultUrl || DEFAULT_MUSE_URL;
  wc.loadURL(targetUrl).catch((err) => console.error('loadURL error:', err));

  notifyRenderer('running-accounts-changed', Array.from(accountViews.keys()));
  return view;
}

async function switchToAccount(accountId) {
  const account = accounts.find((a) => a.id === accountId);
  if (!account || !mainWindow || mainWindow.isDestroyed()) return null;

  // Hide current active view without destroying its session/process
  if (activeAccountId && accountViews.has(activeAccountId)) {
    const prevView = accountViews.get(activeAccountId);
    try {
      mainWindow.contentView.removeChildView(prevView);
    } catch (_) {}
  }

  activeAccountId = account.id;
  const view = await ensureAccountView(account);
  mainWindow.contentView.addChildView(view);
  view.setBounds(computeViewBounds());

  const wc = view.webContents;
  notifyRenderer('nav-state-changed', {
    accountId: account.id,
    url: wc.getURL() || account.url,
    title: wc.getTitle() || account.name,
    canGoBack: wc.canGoBack(),
    canGoForward: wc.canGoForward(),
    isLoading: wc.isLoading(),
    zoomFactor: wc.getZoomFactor()
  });

  return { ok: true, accountId: account.id };
}

function detachActiveView() {
  if (activeAccountId && accountViews.has(activeAccountId) && mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.contentView.removeChildView(accountViews.get(activeAccountId));
    } catch (_) {}
  }
  activeAccountId = null;
}

function destroyAccountView(accountId) {
  const view = accountViews.get(accountId);
  if (view) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.contentView.removeChildView(view);
      } catch (_) {}
    }
    try {
      view.webContents.close();
    } catch (_) {}
    accountViews.delete(accountId);
    notifyRenderer('running-accounts-changed', Array.from(accountViews.keys()));
  }
  const pop = popoutWindows.get(accountId);
  if (pop && !pop.isDestroyed()) {
    pop.close();
  }
  popoutWindows.delete(accountId);
}

async function openPopoutWindow(accountId) {
  const account = accounts.find((a) => a.id === accountId);
  if (!account) return { ok: false, error: '未找到该账号' };

  const existing = popoutWindows.get(accountId);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return { ok: true };
  }

  const partition = getPartition(account.id);
  const ses = session.fromPartition(partition);
  const ua = (account.userAgent || '').trim() || settings.userAgent || DEFAULT_USER_AGENT;
  ses.setUserAgent(ua);
  await applyProxyToSession(ses, partition, account.proxy);

  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    title: `${account.name} — Muse 独立窗口`,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.setUserAgent(ua);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAuthOrAllowedPopup(url, account.url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          parent: win,
          autoHideMenuBar: true,
          webPreferences: {
            partition,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  const targetUrl = (account.url || '').trim() || settings.defaultUrl || DEFAULT_MUSE_URL;
  win.loadURL(targetUrl).catch((err) => console.error('Popout loadURL error:', err));
  win.on('closed', () => popoutWindows.delete(accountId));
  popoutWindows.set(accountId, win);
  return { ok: true };
}

// ---------- Main Window & Tray ----------
function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Muse 多账号工作台');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示主窗口',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    { type: 'separator' },
    {
      label: '退出程序',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    title: 'Muse 多账号工作台',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('resize', () => {
    updateActiveViewBounds();
  });

  mainWindow.on('maximize', () => setTimeout(updateActiveViewBounds, 50));
  mainWindow.on('unmaximize', () => setTimeout(updateActiveViewBounds, 50));

  mainWindow.on('close', (event) => {
    if (!isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

// ---------- IPC Handlers ----------
function registerIpcHandlers() {
  ipcMain.handle('get-initial-state', () => ({
    accounts,
    settings,
    activeAccountId,
    runningAccountIds: Array.from(accountViews.keys()),
    dataPath: app.getPath('userData')
  }));

  ipcMain.handle('switch-account', async (_e, accountId) => {
    return await switchToAccount(accountId);
  });

  ipcMain.handle('launch-all-accounts', async () => {
    for (const acc of accounts) {
      await ensureAccountView(acc);
    }
    if (!activeAccountId && accounts.length > 0) {
      await switchToAccount(accounts[0].id);
    }
    return { ok: true, count: accounts.length };
  });

  ipcMain.handle('add-account', async (_e, payload) => {
    const newAcc = {
      id: generateId(),
      name: (payload.name || '').trim() || `Muse 账号 ${accounts.length + 1}`,
      note: (payload.note || '').trim(),
      url: (payload.url || '').trim() || settings.defaultUrl || DEFAULT_MUSE_URL,
      proxy: (payload.proxy || '').trim(),
      userAgent: (payload.userAgent || '').trim(),
      color: payload.color || '#6366f1',
      createdAt: Date.now()
    };
    accounts.push(newAcc);
    saveAccounts(accounts);
    return { ok: true, account: newAcc, accounts };
  });

  ipcMain.handle('update-account', async (_e, payload) => {
    const idx = accounts.findIndex((a) => a.id === payload.id);
    if (idx === -1) return { ok: false, error: '账号不存在' };

    const updated = {
      ...accounts[idx],
      name: (payload.name || '').trim() || accounts[idx].name,
      note: (payload.note || '').trim(),
      url: (payload.url || '').trim() || settings.defaultUrl || DEFAULT_MUSE_URL,
      proxy: (payload.proxy || '').trim(),
      userAgent: (payload.userAgent || '').trim(),
      color: payload.color || accounts[idx].color
    };
    accounts[idx] = updated;
    saveAccounts(accounts);

    // Apply proxy / UA updates immediately to running session
    const partition = getPartition(updated.id);
    const ses = session.fromPartition(partition);
    const ua = updated.userAgent || settings.userAgent || DEFAULT_USER_AGENT;
    ses.setUserAgent(ua);
    await applyProxyToSession(ses, partition, updated.proxy);
    if (accountViews.has(updated.id)) {
      accountViews.get(updated.id).webContents.setUserAgent(ua);
    }

    return { ok: true, account: updated, accounts };
  });

  ipcMain.handle('delete-account', async (_e, accountId) => {
    const idx = accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return { ok: false, error: '账号不存在' };

    if (activeAccountId === accountId) {
      detachActiveView();
    }
    destroyAccountView(accountId);

    // Clear isolated session data for deleted account
    try {
      const ses = session.fromPartition(getPartition(accountId));
      await ses.clearStorageData();
      await ses.clearCache();
    } catch (err) {
      console.error('Failed to clear deleted account storage:', err);
    }

    accounts.splice(idx, 1);
    saveAccounts(accounts);
    return { ok: true, accounts };
  });

  ipcMain.handle('stop-account', (_e, accountId) => {
    if (activeAccountId === accountId) {
      detachActiveView();
    }
    destroyAccountView(accountId);
    return { ok: true, runningAccountIds: Array.from(accountViews.keys()) };
  });

  ipcMain.handle('clear-account-session', async (_e, accountId) => {
    const account = accounts.find((a) => a.id === accountId);
    if (!account) return { ok: false, error: '账号不存在' };
    const ses = session.fromPartition(getPartition(accountId));
    await ses.clearStorageData();
    await ses.clearCache();
    if (accountViews.has(accountId)) {
      const targetUrl = account.url || settings.defaultUrl || DEFAULT_MUSE_URL;
      await accountViews.get(accountId).webContents.loadURL(targetUrl);
    }
    return { ok: true };
  });

  ipcMain.handle('open-popout', async (_e, accountId) => {
    return await openPopoutWindow(accountId);
  });

  // Navigation controls for active view
  ipcMain.handle('nav-action', (_e, { action, value }) => {
    if (!activeAccountId || !accountViews.has(activeAccountId)) return { ok: false };
    const wc = accountViews.get(activeAccountId).webContents;
    const acc = accounts.find((a) => a.id === activeAccountId);
    switch (action) {
      case 'back':
        if (wc.canGoBack()) wc.goBack();
        break;
      case 'forward':
        if (wc.canGoForward()) wc.goForward();
        break;
      case 'reload':
        wc.reload();
        break;
      case 'home':
        wc.loadURL((acc && acc.url) || settings.defaultUrl || DEFAULT_MUSE_URL);
        break;
      case 'goto':
        if (value) {
          const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
          wc.loadURL(url);
        }
        break;
      case 'zoom-in':
        wc.setZoomFactor(Math.min(2.0, +(wc.getZoomFactor() + 0.1).toFixed(2)));
        break;
      case 'zoom-out':
        wc.setZoomFactor(Math.max(0.5, +(wc.getZoomFactor() - 0.1).toFixed(2)));
        break;
      case 'zoom-reset':
        wc.setZoomFactor(1.0);
        break;
      case 'devtools':
        wc.openDevTools({ mode: 'detach' });
        break;
      default:
        break;
    }
    return { ok: true, zoomFactor: wc.getZoomFactor() };
  });

  // Layout & modal overlay visibility (prevents WebContentsView from covering HTML modals)
  ipcMain.handle('set-overlay-active', (_e, active) => {
    overlayActive = Boolean(active);
    updateActiveViewBounds();
    return { ok: true };
  });

  ipcMain.handle('set-sidebar-width', (_e, width) => {
    sidebarWidth = Number(width) || 256;
    updateActiveViewBounds();
    return { ok: true };
  });

  // Global settings
  ipcMain.handle('save-settings', async (_e, newSettings) => {
    settings = { ...settings, ...newSettings };
    saveSettings(settings);

    // Re-apply proxy to all active account sessions
    for (const acc of accounts) {
      if (accountViews.has(acc.id)) {
        const partition = getPartition(acc.id);
        const ses = session.fromPartition(partition);
        await applyProxyToSession(ses, partition, acc.proxy);
      }
    }
    return { ok: true, settings };
  });

  ipcMain.handle('open-data-folder', () => {
    shell.openPath(app.getPath('userData'));
    return { ok: true };
  });

  // Export / Import account configurations (JSON)
  ipcMain.handle('export-accounts', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: '导出账号列表配置',
      defaultPath: 'muse-accounts-backup.json',
      filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    fs.writeFileSync(filePath, JSON.stringify({ accounts, settings }, null, 2), 'utf8');
    return { ok: true, filePath };
  });

  ipcMain.handle('import-accounts', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: '导入账号列表配置',
      filters: [{ name: 'JSON 配置文件', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths || filePaths.length === 0) return { ok: false, canceled: true };
    try {
      const raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
      const incoming = Array.isArray(raw) ? raw : raw.accounts;
      if (!Array.isArray(incoming)) return { ok: false, error: '配置文件格式不正确' };

      const existingIds = new Set(accounts.map((a) => a.id));
      let added = 0;
      for (const item of incoming) {
        if (!item || !item.name) continue;
        const id = item.id && !existingIds.has(item.id) ? item.id : generateId();
        existingIds.add(id);
        accounts.push({
          id,
          name: String(item.name).trim(),
          note: String(item.note || '').trim(),
          url: String(item.url || settings.defaultUrl || DEFAULT_MUSE_URL).trim(),
          proxy: String(item.proxy || '').trim(),
          userAgent: String(item.userAgent || '').trim(),
          color: item.color || '#6366f1',
          createdAt: item.createdAt || Date.now()
        });
        added++;
      }
      saveAccounts(accounts);
      return { ok: true, added, accounts };
    } catch (err) {
      return { ok: false, error: `解析失败：${err.message}` };
    }
  });
}

// ---------- App Lifecycle ----------
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  settings = loadSettings();
  accounts = loadAccounts();
  registerIpcHandlers();
  createMainWindow();
  createTray();
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
