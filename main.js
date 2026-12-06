const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  ipcMain,
  Menu,
  Tray,
  shell,
  dialog,
  screen,
  net
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');

// ---------- Portable Mode Support ----------
// For electron-builder portable builds, PORTABLE_EXECUTABLE_DIR holds the real directory
// where the user placed the single-file .exe (instead of the temp extraction folder).
const portableBaseDir =
  process.env.PORTABLE_EXECUTABLE_DIR ||
  (app.isPackaged ? path.dirname(app.getPath('exe')) : __dirname);
const portableFlagPath = path.join(portableBaseDir, 'portable.flag');
const isPortableExecutable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
let isPortableMode = false;

if (fs.existsSync(portableFlagPath) || process.argv.includes('--portable')) {
  const portableDataDir = path.join(portableBaseDir, 'data');
  fs.mkdirSync(portableDataDir, { recursive: true });
  app.setPath('userData', portableDataDir);
  isPortableMode = true;
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.musebox.multiaccount.desktop');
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
const GITHUB_RELEASES_API =
  'https://api.github.com/repos/dxl681505/muse-multi-account-desktop/releases/latest';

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
let hasShownTrayBalloon = false;

let sidebarWidth = 256;
const TOOLBAR_HEIGHT = 48;
const FIND_BAR_HEIGHT = 36;
let overlayActive = false;
let findBarOpen = false;

let activeAccountId = null;
const accountViews = new Map(); // accountId -> WebContentsView
const popoutWindows = new Map(); // accountId -> BrowserWindow
const externalBrowserProcs = new Map(); // accountId -> ChildProcess
const proxyAuthMap = new Map(); // partition -> { username, password }
const attachedDownloadSessions = new Set(); // partition
const downloadsMap = new Map(); // downloadId -> savePath

let settings = null;
let accounts = [];
let uiState = null;
let saveUiStateTimer = null;

function getAppIconPath() {
  if (process.platform === 'win32') {
    const icoPath = path.join(__dirname, 'assets', 'icon.ico');
    if (fs.existsSync(icoPath)) return icoPath;
  }
  return path.join(__dirname, 'assets', 'icon.png');
}

// ---------- Storage Helpers ----------
function getAccountsFile() {
  return path.join(app.getPath('userData'), 'accounts.json');
}

function getSettingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function getUiStateFile() {
  return path.join(app.getPath('userData'), 'ui-state.json');
}

function loadSettings() {
  const defaults = {
    defaultUrl: DEFAULT_MUSE_URL,
    globalProxy: '',
    minimizeToTray: true,
    userAgent: DEFAULT_USER_AGENT,
    externalBrowserMode: false,
    browserPath: '',
    autoLaunch: false
  };
  let merged = defaults;
  try {
    const file = getSettingsFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      merged = { ...defaults, ...parsed };
    }
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
  if (app.isPackaged && process.platform === 'win32') {
    try {
      const loginSettings = app.getLoginItemSettings({
        path: process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe')
      });
      merged.autoLaunch = Boolean(loginSettings.openAtLogin);
    } catch (_) {}
  }
  return merged;
}

function saveSettings(nextSettings) {
  const file = getSettingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(nextSettings, null, 2), 'utf8');
}

function applyAutoLaunch(enabled) {
  if (!app.isPackaged || process.platform !== 'win32') return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe')
    });
  } catch (err) {
    console.error('Failed to apply autoLaunch:', err);
  }
}

function loadUiState() {
  const defaults = {
    bounds: { width: 1380, height: 880 },
    isMaximized: false,
    sidebarCollapsed: false,
    lastActiveAccountId: null
  };
  try {
    const file = getUiStateFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { ...defaults, ...parsed };
    }
  } catch (err) {
    console.error('Failed to load uiState:', err);
  }
  return defaults;
}

function saveUiState() {
  if (!uiState) return;
  try {
    const file = getUiStateFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(uiState, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to save uiState:', err);
  }
}

function scheduleSaveUiState() {
  if (saveUiStateTimer) clearTimeout(saveUiStateTimer);
  saveUiStateTimer = setTimeout(() => {
    saveUiStateTimer = null;
    saveUiState();
  }, 300);
}

function getValidatedWindowBounds(savedBounds) {
  const fallback = { width: 1380, height: 880 };
  if (!savedBounds || typeof savedBounds.width !== 'number' || typeof savedBounds.height !== 'number') {
    return fallback;
  }
  const width = Math.max(960, Math.round(savedBounds.width));
  const height = Math.max(620, Math.round(savedBounds.height));

  if (typeof savedBounds.x !== 'number' || typeof savedBounds.y !== 'number') {
    return { width, height };
  }

  const x = Math.round(savedBounds.x);
  const y = Math.round(savedBounds.y);
  const centerX = x + width / 2;
  const centerY = y + height / 2;

  const displays = screen.getAllDisplays();
  const visible = displays.some((d) => {
    const wa = d.workArea;
    return centerX >= wa.x && centerX <= wa.x + wa.width && centerY >= wa.y && centerY <= wa.y + wa.height;
  });

  return visible ? { x, y, width, height } : { width, height };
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

function saveAccounts(nextAccounts) {
  const file = getAccountsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(nextAccounts, null, 2), 'utf8');
}

function generateId() {
  return crypto.randomBytes(6).toString('hex');
}

// ---------- Proxy Helpers ----------
function parseProxyString(rawProxy) {
  const trimmed = (rawProxy || '').trim();
  if (!trimmed) return null;
  try {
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

// ---------- Download Handler ----------
function attachSessionDownloadHandler(ses, partition, accountId) {
  if (attachedDownloadSessions.has(partition)) return;
  attachedDownloadSessions.add(partition);

  ses.on('will-download', (_event, item) => {
    const downloadId = generateId();
    const filename = item.getFilename();
    const acc = accounts.find((a) => a.id === accountId);
    const accountName = acc ? acc.name : 'Muse 账号';

    notifyRenderer('download-event', {
      id: downloadId,
      filename,
      state: 'started',
      accountName
    });

    item.once('done', (_e, state) => {
      const savePath = item.getSavePath();
      if (state === 'completed' && savePath) {
        downloadsMap.set(downloadId, savePath);
      }
      notifyRenderer('download-event', {
        id: downloadId,
        filename,
        state: state === 'completed' ? 'completed' : 'failed',
        accountName
      });
    });
  });
}

// ---------- Account View & External Browser Management ----------
function getPartition(accountId) {
  return `persist:muse_${accountId}`;
}

function getAllRunningIds() {
  return Array.from(new Set([...accountViews.keys(), ...externalBrowserProcs.keys()]));
}

function notifyRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function notifyRunningAccounts() {
  notifyRenderer('running-accounts-changed', getAllRunningIds());
  rebuildTrayMenu();
}

function computeViewBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || overlayActive) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const { width, height } = mainWindow.getContentBounds();
  const topOffset = TOOLBAR_HEIGHT + (findBarOpen ? FIND_BAR_HEIGHT : 0);
  const viewWidth = Math.max(0, width - sidebarWidth);
  const viewHeight = Math.max(0, height - topOffset);
  return {
    x: sidebarWidth,
    y: topOffset,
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

function findSystemBrowser(customPath) {
  const candidates = [
    (customPath || '').trim(),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe')
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getExternalProfileDir(accountId) {
  return path.join(app.getPath('userData'), 'browser-profiles', accountId);
}

async function openInExternalBrowser(accountId) {
  const account = accounts.find((a) => a.id === accountId);
  if (!account) return { ok: false, error: '未找到该账号' };

  const browserExe = findSystemBrowser(settings.browserPath);
  if (!browserExe) {
    return { ok: false, error: '未检测到本机 Chrome 或 Edge 浏览器，请在全局设置中指定浏览器路径' };
  }

  const profileDir = getExternalProfileDir(account.id);
  fs.mkdirSync(profileDir, { recursive: true });

  const targetUrl = (account.url || '').trim() || settings.defaultUrl || DEFAULT_MUSE_URL;
  const args = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window'
  ];

  const effectiveProxy = (account.proxy || '').trim() || (settings.globalProxy || '').trim();
  const parsedProxy = parseProxyString(effectiveProxy);
  if (parsedProxy && parsedProxy.proxyRules) {
    args.push(`--proxy-server=${parsedProxy.proxyRules}`);
  }

  args.push(targetUrl);

  try {
    const child = spawn(browserExe, args, {
      detached: true,
      stdio: 'ignore'
    });
    externalBrowserProcs.set(account.id, child);
    notifyRunningAccounts();
    child.on('exit', () => {
      if (externalBrowserProcs.get(account.id) === child) {
        externalBrowserProcs.delete(account.id);
        notifyRunningAccounts();
      }
    });
    child.unref();
    const browserName = path.basename(browserExe).toLowerCase().includes('chrome') ? 'Chrome' : 'Edge';
    return { ok: true, browserName, profileDir };
  } catch (err) {
    return { ok: false, error: `启动独立浏览器失败：${err.message}` };
  }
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
  attachSessionDownloadHandler(ses, partition, account.id);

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
          icon: getAppIconPath(),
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
    } else if (key === 'f') {
      event.preventDefault();
      notifyRenderer('shortcut-triggered', { type: 'find' });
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

  wc.on('found-in-page', (_e, result) => {
    if (activeAccountId !== account.id || !result) return;
    notifyRenderer('found-in-page', {
      activeMatchOrdinal: result.activeMatchOrdinal,
      matches: result.matches,
      finalUpdate: result.finalUpdate
    });
  });

  wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    notifyRenderer('account-load-error', {
      accountId: account.id,
      errorCode,
      errorDescription,
      url: validatedURL
    });
  });

  wc.on('render-process-gone', (_e, details) => {
    if (details && details.reason === 'clean-exit') return;
    if (accountViews.get(account.id) === view) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.contentView.removeChildView(view);
        } catch (_) {}
      }
      accountViews.delete(account.id);
      if (activeAccountId === account.id) {
        activeAccountId = null;
      }
      notifyRunningAccounts();
      notifyRenderer('account-crashed', {
        accountId: account.id,
        name: account.name,
        reason: details ? details.reason : 'unknown'
      });
    }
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

  notifyRunningAccounts();
  return view;
}

async function switchToAccount(accountId) {
  const account = accounts.find((a) => a.id === accountId);
  if (!account || !mainWindow || mainWindow.isDestroyed()) return null;

  if (activeAccountId && accountViews.has(activeAccountId)) {
    const prevView = accountViews.get(activeAccountId);
    try {
      prevView.webContents.stopFindInPage('clearSelection');
    } catch (_) {}
    try {
      mainWindow.contentView.removeChildView(prevView);
    } catch (_) {}
  }

  activeAccountId = account.id;
  if (uiState) {
    uiState.lastActiveAccountId = account.id;
    scheduleSaveUiState();
  }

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
  }
  const pop = popoutWindows.get(accountId);
  if (pop && !pop.isDestroyed()) {
    pop.close();
  }
  popoutWindows.delete(accountId);
  const extProc = externalBrowserProcs.get(accountId);
  if (extProc && !extProc.killed) {
    try {
      extProc.kill();
    } catch (_) {}
  }
  externalBrowserProcs.delete(accountId);
  notifyRunningAccounts();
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
  attachSessionDownloadHandler(ses, partition, account.id);

  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    title: `${account.name} — Muse 独立窗口`,
    icon: getAppIconPath(),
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
          icon: getAppIconPath(),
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
function showAndFocusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function rebuildTrayMenu() {
  if (!tray) return;
  const runningSet = new Set(getAllRunningIds());
  const quickSwitchSubmenu =
    accounts.length > 0
      ? accounts.slice(0, 20).map((acc) => ({
          label: `${runningSet.has(acc.id) ? '● ' : '○ '}${acc.name}`,
          click: () => {
            showAndFocusMainWindow();
            notifyRenderer('tray-select-account', acc.id);
          }
        }))
      : [{ label: '暂无账号', enabled: false }];

  const template = [
    {
      label: '显示主窗口',
      click: () => showAndFocusMainWindow()
    },
    { type: 'separator' },
    {
      label: '快速切换账号',
      submenu: quickSwitchSubmenu
    },
    {
      label: '全部启动',
      enabled: accounts.length > 0,
      click: async () => {
        if (settings.externalBrowserMode) {
          for (const acc of accounts) {
            await openInExternalBrowser(acc.id);
          }
          return;
        }
        for (const acc of accounts) {
          await ensureAccountView(acc);
        }
        if (!activeAccountId && accounts.length > 0) {
          showAndFocusMainWindow();
          notifyRenderer('tray-select-account', accounts[0].id);
        }
      }
    },
    { type: 'separator' },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: Boolean(settings && settings.autoLaunch),
      click: (menuItem) => {
        settings.autoLaunch = Boolean(menuItem.checked);
        saveSettings(settings);
        applyAutoLaunch(settings.autoLaunch);
        notifyRenderer('settings-updated', settings);
      }
    },
    {
      label: '退出程序',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ];

  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  tray = new Tray(getAppIconPath());
  tray.setToolTip('Muse 多账号工作台');
  rebuildTrayMenu();
  tray.on('double-click', () => {
    showAndFocusMainWindow();
  });
}

function createMainWindow() {
  const initialBounds = getValidatedWindowBounds(uiState && uiState.bounds);
  if (uiState && uiState.sidebarCollapsed) {
    sidebarWidth = 68;
  }

  mainWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: 960,
    minHeight: 620,
    title: 'Muse 多账号工作台',
    icon: getAppIconPath(),
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (uiState && uiState.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const syncBoundsState = () => {
    if (!mainWindow || mainWindow.isDestroyed() || !uiState) return;
    const maximized = mainWindow.isMaximized();
    uiState.isMaximized = maximized;
    if (!maximized && !mainWindow.isMinimized()) {
      uiState.bounds = mainWindow.getBounds();
    }
    scheduleSaveUiState();
  };

  mainWindow.on('resize', () => {
    updateActiveViewBounds();
    syncBoundsState();
  });

  mainWindow.on('move', () => {
    syncBoundsState();
  });

  mainWindow.on('maximize', () => {
    setTimeout(updateActiveViewBounds, 50);
    syncBoundsState();
  });

  mainWindow.on('unmaximize', () => {
    setTimeout(updateActiveViewBounds, 50);
    syncBoundsState();
  });

  mainWindow.on('close', (event) => {
    if (uiState && !mainWindow.isDestroyed()) {
      uiState.isMaximized = mainWindow.isMaximized();
      if (!uiState.isMaximized && !mainWindow.isMinimized()) {
        uiState.bounds = mainWindow.getBounds();
      }
      saveUiState();
    }

    if (!isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
      if (process.platform === 'win32' && tray && !hasShownTrayBalloon) {
        hasShownTrayBalloon = true;
        try {
          tray.displayBalloon({
            title: 'Muse 多账号工作台',
            content: '程序已最小化到系统托盘并在后台保持账号在线，双击托盘图标可恢复窗口。'
          });
        } catch (_) {}
      }
    }
  });
}

// ---------- Semver Helper ----------
function compareSemver(v1, v2) {
  const parse = (v) =>
    String(v || '0')
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(v1);
  const b = parse(v2);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff > 0) return 1;
    if (diff < 0) return -1;
  }
  return 0;
}

// ---------- IPC Handlers ----------
function registerIpcHandlers() {
  ipcMain.handle('get-initial-state', () => {
    if (app.isPackaged && process.platform === 'win32') {
      try {
        const loginSettings = app.getLoginItemSettings({
          path: process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe')
        });
        settings.autoLaunch = Boolean(loginSettings.openAtLogin);
      } catch (_) {}
    }
    return {
      accounts,
      settings,
      activeAccountId,
      runningAccountIds: getAllRunningIds(),
      dataPath: app.getPath('userData'),
      isPortableMode,
      isPortableExecutable,
      appVersion: app.getVersion(),
      uiState,
      detectedBrowser: findSystemBrowser(settings.browserPath)
    };
  });

  ipcMain.handle('switch-account', async (_e, accountId) => {
    return await switchToAccount(accountId);
  });

  ipcMain.handle('launch-all-accounts', async () => {
    if (settings.externalBrowserMode) {
      for (const acc of accounts) {
        await openInExternalBrowser(acc.id);
      }
      return { ok: true, count: accounts.length, external: true };
    }
    for (const acc of accounts) {
      await ensureAccountView(acc);
    }
    if (!activeAccountId && accounts.length > 0) {
      await switchToAccount(accounts[0].id);
    }
    return { ok: true, count: accounts.length, external: false };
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
    rebuildTrayMenu();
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
    rebuildTrayMenu();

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

  ipcMain.handle('reorder-accounts', (_e, orderedIds) => {
    if (!Array.isArray(orderedIds)) return { ok: false, accounts };
    const map = new Map(accounts.map((a) => [a.id, a]));
    const next = [];
    for (const id of orderedIds) {
      if (map.has(id)) {
        next.push(map.get(id));
        map.delete(id);
      }
    }
    for (const rest of map.values()) {
      next.push(rest);
    }
    accounts = next;
    saveAccounts(accounts);
    rebuildTrayMenu();
    return { ok: true, accounts };
  });

  ipcMain.handle('delete-account', async (_e, accountId) => {
    const idx = accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return { ok: false, error: '账号不存在' };

    if (activeAccountId === accountId) {
      detachActiveView();
    }
    destroyAccountView(accountId);

    try {
      const ses = session.fromPartition(getPartition(accountId));
      await ses.clearStorageData();
      await ses.clearCache();
      const profileDir = getExternalProfileDir(accountId);
      if (fs.existsSync(profileDir)) {
        fs.rmSync(profileDir, { recursive: true, force: true });
      }
    } catch (err) {
      console.error('Failed to clear deleted account storage:', err);
    }

    accounts.splice(idx, 1);
    saveAccounts(accounts);
    if (uiState && uiState.lastActiveAccountId === accountId) {
      uiState.lastActiveAccountId = accounts.length > 0 ? accounts[0].id : null;
      saveUiState();
    }
    rebuildTrayMenu();
    return { ok: true, accounts };
  });

  ipcMain.handle('stop-account', (_e, accountId) => {
    if (activeAccountId === accountId) {
      detachActiveView();
    }
    destroyAccountView(accountId);
    return { ok: true, runningAccountIds: getAllRunningIds() };
  });

  ipcMain.handle('clear-account-session', async (_e, accountId) => {
    const account = accounts.find((a) => a.id === accountId);
    if (!account) return { ok: false, error: '账号不存在' };
    const ses = session.fromPartition(getPartition(accountId));
    await ses.clearStorageData();
    await ses.clearCache();
    try {
      const profileDir = getExternalProfileDir(accountId);
      if (fs.existsSync(profileDir)) {
        fs.rmSync(profileDir, { recursive: true, force: true });
      }
    } catch (_) {}
    if (accountViews.has(accountId)) {
      const targetUrl = account.url || settings.defaultUrl || DEFAULT_MUSE_URL;
      await accountViews.get(accountId).webContents.loadURL(targetUrl);
    }
    return { ok: true };
  });

  ipcMain.handle('open-popout', async (_e, accountId) => {
    return await openPopoutWindow(accountId);
  });

  ipcMain.handle('open-external-browser', async (_e, accountId) => {
    return await openInExternalBrowser(accountId);
  });

  ipcMain.handle('browse-browser-exe', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Chrome 或 Edge 浏览器可执行文件',
      filters: [{ name: '可执行文件', extensions: ['exe'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths || filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    return { ok: true, filePath: filePaths[0] };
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

  // Find in page
  ipcMain.handle('set-find-bar-open', (_e, open) => {
    findBarOpen = Boolean(open);
    updateActiveViewBounds();
    return { ok: true };
  });

  ipcMain.handle('find-in-page', (_e, { text, forward = true, findNext = false }) => {
    if (!activeAccountId || !accountViews.has(activeAccountId)) return { ok: false };
    const wc = accountViews.get(activeAccountId).webContents;
    const query = String(text || '');
    if (!query) {
      wc.stopFindInPage('clearSelection');
      return { ok: true, empty: true };
    }
    wc.findInPage(query, { forward: Boolean(forward), findNext: Boolean(findNext) });
    return { ok: true };
  });

  ipcMain.handle('stop-find-in-page', () => {
    if (!activeAccountId || !accountViews.has(activeAccountId)) return { ok: false };
    try {
      accountViews.get(activeAccountId).webContents.stopFindInPage('clearSelection');
    } catch (_) {}
    return { ok: true };
  });

  // Downloads
  ipcMain.handle('open-download', (_e, downloadId) => {
    const filePath = downloadsMap.get(downloadId);
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在或已移动' };
    shell.openPath(filePath);
    return { ok: true };
  });

  ipcMain.handle('show-download-in-folder', (_e, downloadId) => {
    const filePath = downloadsMap.get(downloadId);
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在或已移动' };
    shell.showItemInFolder(filePath);
    return { ok: true };
  });

  // Layout & modal overlay visibility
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

  ipcMain.handle('set-sidebar-collapsed', (_e, collapsed) => {
    const isCollapsed = Boolean(collapsed);
    sidebarWidth = isCollapsed ? 68 : 256;
    if (uiState) {
      uiState.sidebarCollapsed = isCollapsed;
      saveUiState();
    }
    updateActiveViewBounds();
    return { ok: true };
  });

  // Global settings
  ipcMain.handle('save-settings', async (_e, newSettings) => {
    settings = { ...settings, ...newSettings };
    saveSettings(settings);
    applyAutoLaunch(settings.autoLaunch);
    rebuildTrayMenu();

    for (const acc of accounts) {
      if (accountViews.has(acc.id)) {
        const partition = getPartition(acc.id);
        const ses = session.fromPartition(partition);
        await applyProxyToSession(ses, partition, acc.proxy);
      }
    }
    return {
      ok: true,
      settings,
      detectedBrowser: findSystemBrowser(settings.browserPath)
    };
  });

  ipcMain.handle('open-data-folder', () => {
    shell.openPath(app.getPath('userData'));
    return { ok: true };
  });

  ipcMain.handle('open-external-url', (_e, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      shell.openExternal(url);
      return { ok: true };
    }
    return { ok: false };
  });

  // GitHub Releases check
  ipcMain.handle('check-for-updates', async () => {
    const currentVersion = app.getVersion();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await net.fetch(GITHUB_RELEASES_API, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `muse-multi-account-desktop/${currentVersion}`
        },
        signal: controller.signal
      });

      if (resp.status === 404) {
        return {
          ok: true,
          currentVersion,
          hasUpdate: false,
          message: '当前仓库尚未发布正式 Release 版本'
        };
      }
      if (!resp.ok) {
        return {
          ok: false,
          currentVersion,
          error: `GitHub 接口返回状态 ${resp.status}`
        };
      }

      const data = await resp.json();
      const rawTag = data.tag_name || data.name || '';
      const latestVersion = String(rawTag).replace(/^v/i, '');
      const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);
      return {
        ok: true,
        currentVersion,
        latestVersion,
        hasUpdate,
        releaseUrl: data.html_url || 'https://github.com/dxl681505/muse-multi-account-desktop/releases',
        releaseName: data.name || rawTag,
        notes: (data.body || '').slice(0, 500),
        message: hasUpdate ? `发现新版本 v${latestVersion}` : `当前已是最新版本 (v${currentVersion})`
      };
    } catch (err) {
      return {
        ok: false,
        currentVersion,
        error: err && err.name === 'AbortError' ? '检查更新超时，请检查网络连接' : `检查更新失败：${err.message}`
      };
    } finally {
      clearTimeout(timer);
    }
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
      rebuildTrayMenu();
      return { ok: true, added, accounts };
    } catch (err) {
      return { ok: false, error: `解析失败：${err.message}` };
    }
  });
}

// ---------- App Lifecycle ----------
app.on('second-instance', () => {
  showAndFocusMainWindow();
});

app.whenReady().then(() => {
  settings = loadSettings();
  accounts = loadAccounts();
  uiState = loadUiState();
  registerIpcHandlers();
  createMainWindow();
  createTray();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (saveUiStateTimer) {
    clearTimeout(saveUiStateTimer);
    saveUiStateTimer = null;
  }
  saveUiState();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
