const state = {
  accounts: [],
  settings: {},
  activeAccountId: null,
  runningIds: new Set(),
  searchQuery: '',
  sidebarCollapsed: false,
  selectedColor: '#6366f1',
  dataPath: ''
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
const btnZoomOut = document.getElementById('btn-zoom-out');
const btnZoomReset = document.getElementById('btn-zoom-reset');
const btnZoomIn = document.getElementById('btn-zoom-in');
const btnPopout = document.getElementById('btn-popout');
const btnClearSession = document.getElementById('btn-clear-session');
const btnDevtools = document.getElementById('btn-devtools');

const urlInputEl = document.getElementById('url-input');
const activeAccountPillEl = document.getElementById('active-account-pill');
const loadingSpinnerEl = document.getElementById('loading-spinner');

const btnWelcomeStart = document.getElementById('btn-welcome-start');
const btnWelcomeAdd = document.getElementById('btn-welcome-add');

const accountModalEl = document.getElementById('account-modal');
const accountModalTitleEl = document.getElementById('account-modal-title');
const accountFormEl = document.getElementById('account-form');
const settingsModalEl = document.getElementById('settings-modal');
const settingsFormEl = document.getElementById('settings-form');
const toastContainerEl = document.getElementById('toast-container');

// ---------- Utilities ----------
function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  toastContainerEl.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function openModal(modalEl) {
  modalEl.classList.remove('hidden');
  window.museAPI.setOverlayActive(true);
}

function closeModal(modalEl) {
  modalEl.classList.add('hidden');
  const anyOpen =
    !accountModalEl.classList.contains('hidden') ||
    !settingsModalEl.classList.contains('hidden');
  if (!anyOpen) {
    window.museAPI.setOverlayActive(false);
  }
}

function setToolbarEnabled(enabled) {
  [
    btnReload,
    btnHome,
    btnZoomOut,
    btnZoomReset,
    btnZoomIn,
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
  }
}

// ---------- Rendering ----------
function renderAccounts() {
  const q = state.searchQuery.trim().toLowerCase();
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
      item.title = `${acc.name}${acc.note ? ' · ' + acc.note : ''}`;
      item.addEventListener('click', () => selectAccount(acc.id));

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

      const popBtn = document.createElement('button');
      popBtn.className = 'mini-btn';
      popBtn.title = '独立窗口打开';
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
        if (!confirm(`确定要删除账号「${acc.name}」吗？\n删除后将同时清理该账号的本地登录缓存。`)) {
          return;
        }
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

async function selectAccount(accountId) {
  const acc = state.accounts.find((a) => a.id === accountId);
  if (!acc) return;

  state.activeAccountId = accountId;
  activeAccountPillEl.textContent = acc.name;
  activeAccountPillEl.style.background = acc.color || '#6366f1';
  activeAccountPillEl.classList.remove('hidden');
  setToolbarEnabled(true);
  renderAccounts();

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
function openSettingsModal() {
  document.getElementById('set-default-url').value = state.settings.defaultUrl || 'https://www.muse.ai';
  document.getElementById('set-global-proxy').value = state.settings.globalProxy || '';
  document.getElementById('set-ua').value = state.settings.userAgent || '';
  document.getElementById('set-tray').checked = Boolean(state.settings.minimizeToTray);
  document.getElementById('data-path-text').textContent = state.dataPath;
  openModal(settingsModalEl);
}

settingsFormEl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await window.museAPI.saveSettings({
    defaultUrl: document.getElementById('set-default-url').value.trim() || 'https://www.muse.ai',
    globalProxy: document.getElementById('set-global-proxy').value.trim(),
    userAgent: document.getElementById('set-ua').value.trim(),
    minimizeToTray: document.getElementById('set-tray').checked
  });
  if (res.ok) {
    state.settings = res.settings;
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
  window.museAPI.setSidebarWidth(state.sidebarCollapsed ? 68 : 256);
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
  await window.museAPI.launchAllAccounts();
  if (!state.activeAccountId && state.accounts.length > 0) {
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

btnPopout.addEventListener('click', () => {
  if (!state.activeAccountId) return;
  window.museAPI.openPopout(state.activeAccountId);
  showToast('已在独立窗口打开当前账号', 'success');
});

btnClearSession.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  const acc = state.accounts.find((a) => a.id === state.activeAccountId);
  if (!confirm(`确定要清除「${acc ? acc.name : '当前账号'}」的登录缓存与 Cookie 吗？\n清除后需要重新登录该账号。`)) {
    return;
  }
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
    if (!accountModalEl.classList.contains('hidden')) closeModal(accountModalEl);
    if (!settingsModalEl.classList.contains('hidden')) closeModal(settingsModalEl);
    return;
  }
  if (!e.ctrlKey || e.shiftKey || e.altKey) return;
  if (e.key.toLowerCase() === 'n') {
    e.preventDefault();
    openAccountModal();
  } else if (e.key.toLowerCase() === 'r' && state.activeAccountId) {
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
  }
});

window.museAPI.onRunningAccountsChanged((ids) => {
  state.runningIds = new Set(ids || []);
  renderAccounts();
});

window.museAPI.onAccountLoadError((data) => {
  if (data.accountId === state.activeAccountId) {
    showToast(`页面加载失败 (${data.errorDescription})，请检查网络或代理设置`, 'error');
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
  setToolbarEnabled(Boolean(state.activeAccountId));
  renderAccounts();
}

init();
