const state = {
  accounts: [],
  settings: {},
  activeAccountId: null,
  runningIds: new Set(),
  searchQuery: '',
  sidebarCollapsed: false,
  selectedColor: '#6366f1',
  dataPath: '',
  isPortableMode: false,
  isPortableExecutable: false,
  appVersion: '1.1.0',
  detectedBrowser: null,
  findBarOpen: false,
  draggingAccountId: null
};

// ---------- DOM Elements ----------
const sidebarEl = document.getElementById('sidebar');
const accountListEl = document.getElementById('account-list');
const searchInputEl = document.getElementById('search-input');
const runningCountBadgeEl = document.getElementById('running-count-badge');

const btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
const btnAddAccount = document.getElementById('btn-add-account');
const btnLaunchAll = document.getElementById('btn-launch-all');
const btnSettings = document.getElementById('btn-settings');

const btnBack = document.getElementById('btn-back');
const btnForward = document.getElementById('btn-forward');
const btnReload = document.getElementById('btn-reload');
const btnHome = document.getElementById('btn-home');
const btnFind = document.getElementById('btn-find');
const btnZoomOut = document.getElementById('btn-zoom-out');
const btnZoomReset = document.getElementById('btn-zoom-reset');
const btnZoomIn = document.getElementById('btn-zoom-in');
const btnExternalBrowser = document.getElementById('btn-external-browser');
const btnPopout = document.getElementById('btn-popout');
const btnClearSession = document.getElementById('btn-clear-session');
const btnDevtools = document.getElementById('btn-devtools');

const urlInputEl = document.getElementById('url-input');
const activeAccountPillEl = document.getElementById('active-account-pill');
const loadingSpinnerEl = document.getElementById('loading-spinner');

const findBarEl = document.getElementById('find-bar');
const findInputEl = document.getElementById('find-input');
const findCountEl = document.getElementById('find-count');
const btnFindPrev = document.getElementById('btn-find-prev');
const btnFindNext = document.getElementById('btn-find-next');
const btnFindClose = document.getElementById('btn-find-close');

const btnWelcomeStart = document.getElementById('btn-welcome-start');
const btnWelcomeAdd = document.getElementById('btn-welcome-add');

const accountModalEl = document.getElementById('account-modal');
const accountModalTitleEl = document.getElementById('account-modal-title');
const accountFormEl = document.getElementById('account-form');
const settingsModalEl = document.getElementById('settings-modal');
const settingsFormEl = document.getElementById('settings-form');
const confirmModalEl = document.getElementById('confirm-modal');
const confirmTitleEl = document.getElementById('confirm-title');
const confirmMessageEl = document.getElementById('confirm-message');
const btnConfirmOk = document.getElementById('btn-confirm-ok');
const btnConfirmCancel = document.getElementById('btn-confirm-cancel');
const btnConfirmX = document.getElementById('btn-confirm-x');
const toastContainerEl = document.getElementById('toast-container');

let confirmResolver = null;

// ---------- Utilities ----------
function showToast(message, type = 'info', options = {}) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;

  const header = document.createElement('div');
  header.className = 'toast-header';

  const msgSpan = document.createElement('span');
  msgSpan.textContent = message;
  header.appendChild(msgSpan);

  const closeBtn = document.createElement('button');
  closeBtn.className = 'toast-close';
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', () => el.remove());
  header.appendChild(closeBtn);

  el.appendChild(header);

  if (Array.isArray(options.actions) && options.actions.length > 0) {
    const actionsRow = document.createElement('div');
    actionsRow.className = 'toast-actions';
    options.actions.forEach((act) => {
      const btn = document.createElement('button');
      btn.className = 'toast-link-btn';
      btn.textContent = act.label;
      btn.addEventListener('click', () => {
        act.onClick();
        if (act.closeOnClick !== false) el.remove();
      });
      actionsRow.appendChild(btn);
    });
    el.appendChild(actionsRow);
  }

  toastContainerEl.appendChild(el);
  const duration = options.duration || 3600;
  setTimeout(() => {
    if (el.isConnected) el.remove();
  }, duration);
}

function openModal(modalEl) {
  modalEl.classList.remove('hidden');
  window.museAPI.setOverlayActive(true);
}

function closeModal(modalEl) {
  modalEl.classList.add('hidden');
  const anyOpen =
    !accountModalEl.classList.contains('hidden') ||
    !settingsModalEl.classList.contains('hidden') ||
    !confirmModalEl.classList.contains('hidden');
  if (!anyOpen) {
    window.museAPI.setOverlayActive(false);
  }
}

function showConfirmDialog({ title = '确认操作', message = '', confirmText = '确定', danger = false }) {
  return new Promise((resolve) => {
    if (confirmResolver) {
      confirmResolver(false);
      confirmResolver = null;
    }
    confirmTitleEl.textContent = title;
    confirmMessageEl.textContent = message;
    btnConfirmOk.textContent = confirmText;
    btnConfirmOk.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
    confirmResolver = resolve;
    openModal(confirmModalEl);
  });
}

function resolveConfirmDialog(accepted) {
  closeModal(confirmModalEl);
  if (confirmResolver) {
    const res = confirmResolver;
    confirmResolver = null;
    res(Boolean(accepted));
  }
}

btnConfirmOk.addEventListener('click', () => resolveConfirmDialog(true));
btnConfirmCancel.addEventListener('click', () => resolveConfirmDialog(false));
btnConfirmX.addEventListener('click', () => resolveConfirmDialog(false));

function setToolbarEnabled(enabled) {
  [
    btnReload,
    btnHome,
    btnFind,
    btnZoomOut,
    btnZoomReset,
    btnZoomIn,
    btnExternalBrowser,
    btnPopout,
    btnClearSession,
    btnDevtools,
    urlInputEl
  ].forEach((el) => {
    el.disabled = !enabled;
  });
  if (!enabled) {
    btnBack.disabled = true;
    btnForward.disabled = true;
    urlInputEl.value = '';
    btnZoomReset.textContent = '100%';
    activeAccountPillEl.classList.add('hidden');
    loadingSpinnerEl.classList.add('hidden');
    closeFindBar();
  }
}

// ---------- Find Bar ----------
function openFindBar() {
  if (!state.activeAccountId || state.settings.externalBrowserMode) return;
  if (!state.findBarOpen) {
    state.findBarOpen = true;
    findBarEl.classList.remove('hidden');
    window.museAPI.setFindBarOpen(true);
  }
  findInputEl.focus();
  findInputEl.select();
}

function closeFindBar() {
  if (!state.findBarOpen) return;
  state.findBarOpen = false;
  findBarEl.classList.add('hidden');
  findCountEl.textContent = '0 / 0';
  window.museAPI.stopFindInPage();
  window.museAPI.setFindBarOpen(false);
}

function triggerFind(forward = true, findNext = false) {
  const text = findInputEl.value;
  if (!text) {
    findCountEl.textContent = '0 / 0';
    window.museAPI.stopFindInPage();
    return;
  }
  window.museAPI.findInPage({ text, forward, findNext });
}

btnFind.addEventListener('click', openFindBar);
btnFindClose.addEventListener('click', closeFindBar);
btnFindNext.addEventListener('click', () => triggerFind(true, true));
btnFindPrev.addEventListener('click', () => triggerFind(false, true));
findInputEl.addEventListener('input', () => triggerFind(true, false));
findInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    triggerFind(!e.shiftKey, true);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeFindBar();
  }
});

// ---------- Rendering ----------
function clearDragClasses() {
  document.querySelectorAll('.account-item').forEach((el) => {
    el.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
  });
}

function renderAccounts() {
  const q = state.searchQuery.trim().toLowerCase();
  const canDrag = !q;
  const filtered = state.accounts.filter((a) => {
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      (a.note || '').toLowerCase().includes(q) ||
      (a.proxy || '').toLowerCase().includes(q)
    );
  });

  accountListEl.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'text-align:center;color:#64748b;padding:24px 8px;font-size:12px;';
    empty.textContent = state.accounts.length === 0 ? '暂无账号，点击上方「+ 添加账号」开始' : '没有匹配的账号';
    accountListEl.appendChild(empty);
  } else {
    filtered.forEach((acc, index) => {
      const isActive = acc.id === state.activeAccountId;
      const isRunning = state.runningIds.has(acc.id);

      const item = document.createElement('div');
      item.className = `account-item${isActive ? ' active' : ''}`;
      item.dataset.id = acc.id;
      item.title = `${acc.name}${acc.note ? ' · ' + acc.note : ''}${canDrag ? '\n提示：可按住拖动调整排序' : ''}`;
      item.addEventListener('click', () => selectAccount(acc.id));

      if (canDrag) {
        item.draggable = true;
        item.addEventListener('dragstart', (e) => {
          state.draggingAccountId = acc.id;
          item.classList.add('dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', acc.id);
          }
        });
        item.addEventListener('dragover', (e) => {
          if (!state.draggingAccountId || state.draggingAccountId === acc.id) return;
          e.preventDefault();
          const rect = item.getBoundingClientRect();
          const isTop = e.clientY - rect.top < rect.height / 2;
          item.classList.toggle('drag-over-top', isTop);
          item.classList.toggle('drag-over-bottom', !isTop);
        });
        item.addEventListener('dragleave', () => {
          item.classList.remove('drag-over-top', 'drag-over-bottom');
        });
        item.addEventListener('drop', async (e) => {
          e.preventDefault();
          const fromId = state.draggingAccountId;
          const rect = item.getBoundingClientRect();
          const insertBefore = e.clientY - rect.top < rect.height / 2;
          clearDragClasses();
          state.draggingAccountId = null;

          if (!fromId || fromId === acc.id) return;
          const fromIdx = state.accounts.findIndex((a) => a.id === fromId);
          if (fromIdx === -1) return;

          const [moved] = state.accounts.splice(fromIdx, 1);
          let targetIdx = state.accounts.findIndex((a) => a.id === acc.id);
          if (targetIdx === -1) return;
          if (!insertBefore) targetIdx += 1;
          state.accounts.splice(targetIdx, 0, moved);

          renderAccounts();
          const res = await window.museAPI.reorderAccounts(state.accounts.map((a) => a.id));
          if (res && res.ok && Array.isArray(res.accounts)) {
            state.accounts = res.accounts;
            renderAccounts();
          }
        });
        item.addEventListener('dragend', () => {
          state.draggingAccountId = null;
          clearDragClasses();
        });
      }

      const avatar = document.createElement('div');
      avatar.className = 'account-avatar';
      avatar.style.background = acc.color || '#6366f1';
      avatar.textContent = (acc.name || 'M').slice(0, 1).toUpperCase();

      const dot = document.createElement('span');
      dot.className = `status-dot${isRunning ? ' online' : ''}`;
      avatar.appendChild(dot);

      const info = document.createElement('div');
      info.className = 'account-info';

      const nameRow = document.createElement('div');
      nameRow.className = 'account-name-row';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'account-name';
      nameSpan.textContent = acc.name;
      nameRow.appendChild(nameSpan);

      if (index < 9 && !q) {
        const sc = document.createElement('span');
        sc.className = 'shortcut-tag';
        sc.textContent = `^${index + 1}`;
        nameRow.appendChild(sc);
      }

      const meta = document.createElement('div');
      meta.className = 'account-meta';
      if (acc.proxy) {
        const proxyTag = document.createElement('span');
        proxyTag.className = 'proxy-tag';
        proxyTag.textContent = '[独立代理]';
        meta.appendChild(proxyTag);
      }
      const noteText = document.createTextNode(
        acc.note || (isRunning ? '运行中' : '未启动 · 点击登录')
      );
      meta.appendChild(noteText);

      info.appendChild(nameRow);
      info.appendChild(meta);

      // Hover quick actions
      const actions = document.createElement('div');
      actions.className = 'account-hover-actions';

      const extBtn = document.createElement('button');
      extBtn.className = 'mini-btn';
      extBtn.title = '用本机独立 Chrome/Edge 隔离窗口打开（支持 Google 登录）';
      extBtn.textContent = '🌐';
      extBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await launchExternalBrowser(acc);
      });

      const popBtn = document.createElement('button');
      popBtn.className = 'mini-btn';
      popBtn.title = '独立内置窗口打开';
      popBtn.textContent = '❐';
      popBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.museAPI.openPopout(acc.id);
        showToast(`已在独立窗口打开「${acc.name}」`, 'success');
      });

      const editBtn = document.createElement('button');
      editBtn.className = 'mini-btn';
      editBtn.title = '编辑账号配置';
      editBtn.textContent = '✎';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openAccountModal(acc);
      });

      actions.appendChild(extBtn);
      actions.appendChild(popBtn);
      actions.appendChild(editBtn);

      if (isRunning) {
        const stopBtn = document.createElement('button');
        stopBtn.className = 'mini-btn';
        stopBtn.title = '关闭后台进程（保留登录态）';
        stopBtn.textContent = '■';
        stopBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const res = await window.museAPI.stopAccount(acc.id);
          if (state.activeAccountId === acc.id) {
            state.activeAccountId = null;
            setToolbarEnabled(false);
          }
          state.runningIds = new Set(res.runningAccountIds || []);
          renderAccounts();
          showToast(`已停止「${acc.name}」的页面进程`);
        });
        actions.appendChild(stopBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'mini-btn danger';
      delBtn.title = '删除账号并清理缓存';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const confirmed = await showConfirmDialog({
          title: '删除账号',
          message: `确定要删除账号「${acc.name}」吗？\n删除后将同时清理该账号的本地登录缓存与独立浏览器配置。`,
          confirmText: '确认删除',
          danger: true
        });
        if (!confirmed) return;

        const res = await window.museAPI.deleteAccount(acc.id);
        if (res.ok) {
          state.accounts = res.accounts;
          if (state.activeAccountId === acc.id) {
            state.activeAccountId = null;
            setToolbarEnabled(false);
          }
          state.runningIds.delete(acc.id);
          renderAccounts();
          showToast(`已删除「${acc.name}」`);
        }
      });
      actions.appendChild(delBtn);

      item.appendChild(avatar);
      item.appendChild(info);
      item.appendChild(actions);
      accountListEl.appendChild(item);
    });
  }

  runningCountBadgeEl.textContent = `在线: ${state.runningIds.size}`;
}

async function launchExternalBrowser(acc) {
  const res = await window.museAPI.openExternalBrowser(acc.id);
  if (res && res.ok) {
    showToast(`已用独立 ${res.browserName} 窗口打开「${acc.name}」（支持 Google 登录）`, 'success');
  } else {
    showToast((res && res.error) || '启动独立浏览器失败', 'error');
  }
}

async function selectAccount(accountId) {
  const acc = state.accounts.find((a) => a.id === accountId);
  if (!acc) return;

  if (state.activeAccountId !== accountId && state.findBarOpen) {
    closeFindBar();
  }

  state.activeAccountId = accountId;
  activeAccountPillEl.textContent = acc.name;
  activeAccountPillEl.style.background = acc.color || '#6366f1';
  activeAccountPillEl.classList.remove('hidden');
  setToolbarEnabled(true);
  renderAccounts();

  if (state.settings.externalBrowserMode) {
    await launchExternalBrowser(acc);
    return;
  }

  await window.museAPI.switchAccount(accountId);
}

// ---------- Account Modal ----------
function setSelectedColor(color) {
  state.selectedColor = color;
  document.querySelectorAll('#color-swatches .swatch').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.color === color);
  });
}

function openAccountModal(account = null) {
  document.getElementById('acc-id').value = account ? account.id : '';
  document.getElementById('acc-name').value = account ? account.name : '';
  document.getElementById('acc-note').value = account ? account.note || '' : '';
  document.getElementById('acc-url').value =
    account ? account.url || state.settings.defaultUrl : state.settings.defaultUrl || 'https://www.muse.ai';
  document.getElementById('acc-proxy').value = account ? account.proxy || '' : '';
  document.getElementById('acc-ua').value = account ? account.userAgent || '' : '';
  setSelectedColor(account ? account.color || '#6366f1' : '#6366f1');
  accountModalTitleEl.textContent = account ? '编辑 Muse 账号配置' : '添加 Muse 账号';
  openModal(accountModalEl);
  setTimeout(() => document.getElementById('acc-name').focus(), 40);
}

accountFormEl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('acc-id').value;
  const payload = {
    id,
    name: document.getElementById('acc-name').value,
    note: document.getElementById('acc-note').value,
    url: document.getElementById('acc-url').value,
    proxy: document.getElementById('acc-proxy').value,
    userAgent: document.getElementById('acc-ua').value,
    color: state.selectedColor
  };

  if (id) {
    const res = await window.museAPI.updateAccount(payload);
    if (res.ok) {
      state.accounts = res.accounts;
      closeModal(accountModalEl);
      renderAccounts();
      if (state.activeAccountId === id) {
        activeAccountPillEl.textContent = res.account.name;
        activeAccountPillEl.style.background = res.account.color;
      }
      showToast('账号配置已更新', 'success');
    }
  } else {
    const res = await window.museAPI.addAccount(payload);
    if (res.ok) {
      state.accounts = res.accounts;
      closeModal(accountModalEl);
      renderAccounts();
      showToast(`已添加账号「${res.account.name}」`, 'success');
      await selectAccount(res.account.id);
    }
  }
});

// ---------- Settings Modal ----------
function updateDetectedBrowserHint() {
  const hintEl = document.getElementById('detected-browser-hint');
  const custom = document.getElementById('set-browser-path').value.trim();
  if (custom) {
    hintEl.textContent = `当前将优先使用自定义路径：${custom}`;
  } else if (state.detectedBrowser) {
    hintEl.textContent = `已自动检测到本机浏览器：${state.detectedBrowser}`;
  } else {
    hintEl.textContent = '未在默认目录检测到 Chrome / Edge，如使用独立浏览器登录请手动指定路径';
  }
}

function openSettingsModal() {
  const modeLabel = state.isPortableMode
    ? '便携数据模式 (./data)'
    : state.isPortableExecutable
      ? '绿色便携版'
      : '安装版 / 标准模式';
  document.getElementById('app-version-badge').textContent = `当前版本：v${state.appVersion} · ${modeLabel}`;
  document.getElementById('update-result-box').classList.add('hidden');
  document.getElementById('set-default-url').value = state.settings.defaultUrl || 'https://www.muse.ai';
  document.getElementById('set-global-proxy').value = state.settings.globalProxy || '';
  document.getElementById('set-ua').value = state.settings.userAgent || '';
  document.getElementById('set-external-browser').checked = Boolean(state.settings.externalBrowserMode);
  document.getElementById('set-browser-path').value = state.settings.browserPath || '';
  document.getElementById('set-auto-launch').checked = Boolean(state.settings.autoLaunch);
  document.getElementById('set-tray').checked = Boolean(state.settings.minimizeToTray);
  document.getElementById('data-path-text').textContent = state.dataPath;
  updateDetectedBrowserHint();
  openModal(settingsModalEl);
}

document.getElementById('set-browser-path').addEventListener('input', updateDetectedBrowserHint);

document.getElementById('btn-browse-browser').addEventListener('click', async () => {
  const res = await window.museAPI.browseBrowserExe();
  if (res && res.ok && res.filePath) {
    document.getElementById('set-browser-path').value = res.filePath;
    updateDetectedBrowserHint();
  }
});

document.getElementById('btn-check-update').addEventListener('click', async () => {
  const btn = document.getElementById('btn-check-update');
  const box = document.getElementById('update-result-box');
  btn.disabled = true;
  btn.textContent = '检查中...';
  box.classList.add('hidden');
  box.innerHTML = '';

  const res = await window.museAPI.checkForUpdates();
  btn.disabled = false;
  btn.textContent = '检查更新';
  box.classList.remove('hidden');

  if (!res || !res.ok) {
    box.textContent = (res && res.error) || '检查更新失败，请稍后重试';
    return;
  }

  const textSpan = document.createElement('span');
  textSpan.textContent = res.message || `当前版本 v${res.currentVersion}`;
  box.appendChild(textSpan);

  if (res.hasUpdate && res.releaseUrl) {
    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'btn btn-primary btn-sm';
    dlBtn.textContent = '前往下载';
    dlBtn.addEventListener('click', () => window.museAPI.openExternalUrl(res.releaseUrl));
    box.appendChild(dlBtn);
  }
});

settingsFormEl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await window.museAPI.saveSettings({
    defaultUrl: document.getElementById('set-default-url').value.trim() || 'https://www.muse.ai',
    globalProxy: document.getElementById('set-global-proxy').value.trim(),
    userAgent: document.getElementById('set-ua').value.trim(),
    externalBrowserMode: document.getElementById('set-external-browser').checked,
    browserPath: document.getElementById('set-browser-path').value.trim(),
    autoLaunch: document.getElementById('set-auto-launch').checked,
    minimizeToTray: document.getElementById('set-tray').checked
  });
  if (res.ok) {
    state.settings = res.settings;
    state.detectedBrowser = res.detectedBrowser || null;
    closeModal(settingsModalEl);
    showToast('全局设置已保存并立即生效', 'success');
  }
});

// ---------- Event Bindings ----------
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.close);
    if (target) closeModal(target);
  });
});

document.querySelectorAll('#color-swatches .swatch').forEach((btn) => {
  btn.addEventListener('click', () => setSelectedColor(btn.dataset.color));
});

document.querySelectorAll('.chip-btn[data-url]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('acc-url').value = btn.dataset.url;
  });
});

btnToggleSidebar.addEventListener('click', () => {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  sidebarEl.classList.toggle('collapsed', state.sidebarCollapsed);
  window.museAPI.setSidebarCollapsed(state.sidebarCollapsed);
});

searchInputEl.addEventListener('input', (e) => {
  state.searchQuery = e.target.value;
  renderAccounts();
});

btnAddAccount.addEventListener('click', () => openAccountModal());
btnWelcomeAdd.addEventListener('click', () => openAccountModal());
btnWelcomeStart.addEventListener('click', () => {
  if (state.accounts.length > 0) {
    selectAccount(state.accounts[0].id);
  } else {
    openAccountModal();
  }
});

btnLaunchAll.addEventListener('click', async () => {
  if (state.accounts.length === 0) {
    showToast('请先添加至少一个账号', 'error');
    return;
  }
  showToast(`正在后台同时启动全部 ${state.accounts.length} 个账号...`);
  const res = await window.museAPI.launchAllAccounts();
  if (res && !res.external && !state.activeAccountId && state.accounts.length > 0) {
    await selectAccount(state.accounts[0].id);
  }
});

btnSettings.addEventListener('click', openSettingsModal);

document.getElementById('btn-open-data-dir').addEventListener('click', () => {
  window.museAPI.openDataFolder();
});

document.getElementById('btn-export-accounts').addEventListener('click', async () => {
  const res = await window.museAPI.exportAccounts();
  if (res.ok) showToast('账号配置已导出', 'success');
});

document.getElementById('btn-import-accounts').addEventListener('click', async () => {
  const res = await window.museAPI.importAccounts();
  if (res.ok) {
    state.accounts = res.accounts;
    renderAccounts();
    showToast(`成功导入 ${res.added} 个账号配置`, 'success');
  } else if (!res.canceled) {
    showToast(res.error || '导入失败', 'error');
  }
});

// Toolbar actions
btnBack.addEventListener('click', () => window.museAPI.navAction('back'));
btnForward.addEventListener('click', () => window.museAPI.navAction('forward'));
btnReload.addEventListener('click', () => window.museAPI.navAction('reload'));
btnHome.addEventListener('click', () => window.museAPI.navAction('home'));
btnDevtools.addEventListener('click', () => window.museAPI.navAction('devtools'));

btnZoomOut.addEventListener('click', async () => {
  const res = await window.museAPI.navAction('zoom-out');
  if (res.zoomFactor) btnZoomReset.textContent = `${Math.round(res.zoomFactor * 100)}%`;
});
btnZoomReset.addEventListener('click', async () => {
  await window.museAPI.navAction('zoom-reset');
  btnZoomReset.textContent = '100%';
});
btnZoomIn.addEventListener('click', async () => {
  const res = await window.museAPI.navAction('zoom-in');
  if (res.zoomFactor) btnZoomReset.textContent = `${Math.round(res.zoomFactor * 100)}%`;
});

btnExternalBrowser.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  const acc = state.accounts.find((a) => a.id === state.activeAccountId);
  if (acc) await launchExternalBrowser(acc);
});

btnPopout.addEventListener('click', () => {
  if (!state.activeAccountId) return;
  window.museAPI.openPopout(state.activeAccountId);
  showToast('已在独立窗口打开当前账号', 'success');
});

btnClearSession.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  const acc = state.accounts.find((a) => a.id === state.activeAccountId);
  const confirmed = await showConfirmDialog({
    title: '清除账号登录缓存',
    message: `确定要清除「${acc ? acc.name : '当前账号'}」的登录缓存与 Cookie 吗？\n清除后需要重新登录该账号。`,
    confirmText: '确认清除',
    danger: true
  });
  if (!confirmed) return;

  await window.museAPI.clearAccountSession(state.activeAccountId);
  showToast('已清除该账号缓存并重新加载', 'success');
});

urlInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const val = urlInputEl.value.trim();
    if (val) window.museAPI.navAction('goto', val);
  }
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!confirmModalEl.classList.contains('hidden')) {
      resolveConfirmDialog(false);
      return;
    }
    if (!accountModalEl.classList.contains('hidden')) {
      closeModal(accountModalEl);
      return;
    }
    if (!settingsModalEl.classList.contains('hidden')) {
      closeModal(settingsModalEl);
      return;
    }
    if (state.findBarOpen) {
      closeFindBar();
    }
    return;
  }
  if (!e.ctrlKey || e.shiftKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'n') {
    e.preventDefault();
    openAccountModal();
  } else if (key === 'f' && state.activeAccountId) {
    e.preventDefault();
    openFindBar();
  } else if (key === 'r' && state.activeAccountId) {
    e.preventDefault();
    window.museAPI.navAction('reload');
  } else if (e.key >= '1' && e.key <= '9') {
    const idx = Number(e.key) - 1;
    if (state.accounts[idx]) {
      e.preventDefault();
      selectAccount(state.accounts[idx].id);
    }
  }
});

// ---------- IPC Listeners ----------
window.museAPI.onNavStateChanged((data) => {
  if (data.accountId !== state.activeAccountId) return;
  if (document.activeElement !== urlInputEl) {
    urlInputEl.value = data.url || '';
  }
  btnBack.disabled = !data.canGoBack;
  btnForward.disabled = !data.canGoForward;
  loadingSpinnerEl.classList.toggle('hidden', !data.isLoading);
  if (typeof data.zoomFactor === 'number') {
    btnZoomReset.textContent = `${Math.round(data.zoomFactor * 100)}%`;
  }
});

window.museAPI.onShortcutTriggered((data) => {
  if (!data) return;
  if (data.type === 'switch' && state.accounts[data.index]) {
    selectAccount(state.accounts[data.index].id);
  } else if (data.type === 'new-account') {
    openAccountModal();
  } else if (data.type === 'find') {
    openFindBar();
  }
});

window.museAPI.onRunningAccountsChanged((ids) => {
  state.runningIds = new Set(ids || []);
  renderAccounts();
});

window.museAPI.onFoundInPage((data) => {
  if (!data) return;
  const current = data.activeMatchOrdinal || 0;
  const total = data.matches || 0;
  findCountEl.textContent = `${current} / ${total}`;
});

window.museAPI.onAccountLoadError((data) => {
  if (data.accountId === state.activeAccountId) {
    showToast(`页面加载失败 (${data.errorDescription})，请检查网络或代理设置`, 'error', {
      duration: 6000,
      actions: [
        {
          label: '重试加载',
          onClick: () => window.museAPI.navAction('reload')
        }
      ]
    });
  }
});

window.museAPI.onAccountCrashed((data) => {
  if (!data) return;
  if (state.activeAccountId === data.accountId) {
    state.activeAccountId = null;
    setToolbarEnabled(false);
    renderAccounts();
  }
  showToast(`账号「${data.name || '当前页面'}」进程意外终止 (${data.reason})`, 'error', {
    duration: 8000,
    actions: [
      {
        label: '重新加载',
        onClick: () => selectAccount(data.accountId)
      }
    ]
  });
});

window.museAPI.onDownloadEvent((data) => {
  if (!data) return;
  if (data.state === 'started') {
    showToast(`正在下载（${data.accountName}）：${data.filename}`);
  } else if (data.state === 'completed') {
    showToast(`下载完成：${data.filename}`, 'success', {
      duration: 7000,
      actions: [
        {
          label: '打开文件',
          onClick: () => window.museAPI.openDownload(data.id)
        },
        {
          label: '打开目录',
          onClick: () => window.museAPI.showDownloadInFolder(data.id)
        }
      ]
    });
  } else if (data.state === 'failed') {
    showToast(`下载失败或已取消：${data.filename}`, 'error');
  }
});

window.museAPI.onTraySelectAccount((accountId) => {
  if (accountId) selectAccount(accountId);
});

window.museAPI.onSettingsUpdated((nextSettings) => {
  if (nextSettings) {
    state.settings = nextSettings;
  }
});

// ---------- Init ----------
async function init() {
  const initial = await window.museAPI.getInitialState();
  state.accounts = initial.accounts || [];
  state.settings = initial.settings || {};
  state.activeAccountId = initial.activeAccountId || null;
  state.runningIds = new Set(initial.runningAccountIds || []);
  state.dataPath = initial.dataPath || '';
  state.isPortableMode = Boolean(initial.isPortableMode);
  state.isPortableExecutable = Boolean(initial.isPortableExecutable);
  state.appVersion = initial.appVersion || '1.1.0';
  state.detectedBrowser = initial.detectedBrowser || null;

  const ui = initial.uiState || {};
  state.sidebarCollapsed = Boolean(ui.sidebarCollapsed);
  sidebarEl.classList.toggle('collapsed', state.sidebarCollapsed);

  setToolbarEnabled(Boolean(state.activeAccountId));
  renderAccounts();

  if (!state.activeAccountId && ui.lastActiveAccountId && !state.settings.externalBrowserMode) {
    const exists = state.accounts.some((a) => a.id === ui.lastActiveAccountId);
    if (exists) {
      await selectAccount(ui.lastActiveAccountId);
    }
  }
}

init();
