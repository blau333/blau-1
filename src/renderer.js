// ─── State ────────────────────────────────────────────────────────────────────
const state = {
  user: null,
  currentDrive: null,
  currentFolder: null,
  allPhotos: [],
  photoMeta: {},
  filteredPhotos: [],
  displayedPhotos: [],
  selectedPaths: new Set(),
  currentFilter: 'all',
  currentFolderFilter: null,
  viewMode: 'grid',
  thumbSize: 200,
  lbIndex: 0,
  searchQuery: '',
  sortMode: 'date-desc',
  loadedThumbs: 0,
  totalThumbs: 0,
  photosPerPage: 30,
  displayedPhotoCount: 0,
  isLoadingMore: false,
};

// ─── Shortcuts ────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const pv = window.api;

// ─── Notification ─────────────────────────────────────────────────────────────
let notifTimer = null;
function notify(msg, type = 'info') {
  const el = $('notification');
  el.textContent = msg;
  el.className = `notification ${type}`;
  el.style.display = 'block';
  clearTimeout(notifTimer);
  notifTimer = setTimeout(() => { el.style.display = 'none'; }, 2800);
}

// ─── Screen ───────────────────────────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(id).classList.add('active');
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
let authMode = 'login';

document.querySelectorAll('.auth-tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.auth-tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    authMode = btn.dataset.tab;
    $('auth-submit').textContent = authMode === 'login' ? 'Войти' : 'Создать аккаунт';
    $('auth-error').textContent = '';
  });
});

$('auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  const username = $('auth-username').value.trim();
  const password = $('auth-password').value;
  if (!username || !password) { $('auth-error').textContent = 'Заполните все поля'; return; }

  let res;
  if (authMode === 'login') {
    res = await pv.login(username, password);
  } else {
    res = await pv.register(username, password);
    if (res.success) res = await pv.login(username, password);
  }

  if (res.success) {
    setUser(res.user);
    showScreen('app-screen');
    loadDrives();
  } else {
    $('auth-error').textContent = res.error || 'Ошибка';
  }
});

$('btn-skip').addEventListener('click', () => {
  setUser(null);
  showScreen('app-screen');
  loadDrives();
});

function setUser(user) {
  state.user = user;
  if (user) {
    $('user-name').textContent = user.username;
    $('user-avatar').textContent = user.username[0].toUpperCase();
    $('user-avatar').style.background = user.avatar_color || '#7c6ef5';
  } else {
    $('user-name').textContent = 'Гость';
    $('user-avatar').textContent = '?';
    $('user-avatar').style.background = '#3a3a4a';
  }
}

$('btn-logout').addEventListener('click', async () => {
  await pv.logout();
  state.user = null;
  state.allPhotos = [];
  state.photoMeta = {};
  renderGallery();
  showScreen('auth-screen');
  $('auth-username').value = '';
  $('auth-password').value = '';
  $('auth-error').textContent = '';
});

// Проверить последнего пользователя при запуске
async function checkAutoLogin() {
  const res = await pv.getLastUser();
  if (res.success) {
    setUser(res.user);
    showScreen('app-screen');
    loadDrives();
  }
}

// Запустить проверку при загрузке страницы
window.addEventListener('load', checkAutoLogin);

// ─── Window Controls ──────────────────────────────────────────────────────────
$('btn-min').addEventListener('click', () => pv.minimize());
$('btn-max').addEventListener('click', () => pv.maximize());
$('btn-close').addEventListener('click', () => pv.closeApp());

// ─── Drive Detection ──────────────────────────────────────────────────────────
async function loadDrives() {
  const drives = await pv.getDrives();
  renderDrives(drives);
}

function renderDrives(drives) {
  const list = $('drives-list');
  if (!drives.length) {
    list.innerHTML = '<div class="drives-empty">Нет подключённых устройств</div>';
    return;
  }
  list.innerHTML = '';
  drives.forEach(d => {
    const item = document.createElement('button');
    item.className = 'drive-item';
    item.dataset.path = d.path;
    item.innerHTML = `<span class="drive-icon">💾</span><span>${d.label}</span>`;
    item.addEventListener('click', () => selectDrive(d));
    list.appendChild(item);
  });
}

pv.onDriveConnected(async (drive) => {
  showDriveToast(`Подключено: ${drive.label}`);
  await loadDrives();
  // Auto-load if user has saved config for this drive
  if (state.user) {
    const cfg = await pv.getDriveConfig({ userId: state.user.id, driveSerial: drive.path });
    if (cfg) {
      selectDrive({ path: drive.path, label: drive.label }, cfg.root_folder);
    }
  }
});

pv.onDriveDisconnected((drive) => {
  showDriveToast(`Отключено: ${drive.label}`, true);
  loadDrives();
  if (state.currentDrive === drive.path) {
    state.currentDrive = null;
    state.allPhotos = [];
    renderGallery();
    notify('Устройство отключено', 'error');
  }
});

function showDriveToast(msg, removed = false) {
  const existing = document.querySelector('.drive-toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.className = 'drive-toast';
  toast.innerHTML = `<span>${removed ? '🔌' : '✅'}</span><span>${msg}</span>`;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

async function selectDrive(drive, overrideFolder = null) {
  document.querySelectorAll('.drive-item').forEach(d => {
    d.classList.toggle('active', d.dataset.path === drive.path);
  });

  state.currentDrive = drive.path;

  let rootFolder = overrideFolder;
  if (!rootFolder && state.user) {
    const cfg = await pv.getDriveConfig({ userId: state.user.id, driveSerial: drive.path });
    if (cfg) rootFolder = cfg.root_folder;
  }

  if (!rootFolder) {
    // Ask user to pick a folder
    rootFolder = await pv.selectFolder();
    if (!rootFolder) return;
    if (state.user) {
      await pv.saveDriveConfig({
        userId: state.user.id,
        driveSerial: drive.path,
        driveLabel: drive.label,
        rootFolder,
      });
    }
  }

  state.currentFolder = rootFolder;
  await scanAndLoad(rootFolder);
}

// ─── Browse Folder Button ─────────────────────────────────────────────────────
$('btn-browse-folder').addEventListener('click', async () => {
  const folder = await pv.selectFolder();
  if (!folder) return;
  state.currentFolder = folder;
  await scanAndLoad(folder);
});

$('empty-browse').addEventListener('click', () => $('btn-browse-folder').click());

$('empty-add-to-folder').addEventListener('click', async () => {
  // Get all photos that are not in the current folder
  const photosOutside = state.allPhotos.filter(p => {
    if (state.currentFolderFilter === 'root') return p.dir !== '.';
    return p.dir !== state.currentFolderFilter && !p.dir.startsWith(state.currentFolderFilter + '/');
  });
  
  if (photosOutside.length === 0) {
    notify('Нет фотографий для добавления', 'info');
    return;
  }
  
  // Open move dialog
  const targetPath = state.currentFolder + '\\' + state.currentFolderFilter;
  const results = await pv.moveFiles(photosOutside.map(p => p.path), targetPath);
  const moved = results.filter(r => r.success).length;
  notify(`Перемещено ${moved} фото`, 'success');
  
  // Update state
  results.filter(r => r.success).forEach(r => {
    const photo = state.allPhotos.find(p => p.path === r.src);
    if (photo) {
      imageCache.delete(photo.path);
      photo.path = r.dest;
      photo.dir = state.currentFolderFilter;
    }
  });
  
  clearSelection();
  applyFiltersAndRender();
});

// ─── Scan & Load ─────────────────────────────────────────────────────────────
async function scanAndLoad(folder) {
  $('empty-state').style.display = 'none';
  $('loading-state').style.display = 'flex';
  $('photo-grid').style.display = 'none';

  const photos = await pv.scanPhotos(folder);
  state.allPhotos = photos;

  // Load meta
  state.photoMeta = {};
  if (state.user && state.currentDrive) {
    const metaList = await pv.getAllPhotoMeta({ userId: state.user.id, driveSerial: state.currentDrive });
    metaList.forEach(m => {
      state.photoMeta[m.original_path || m.originalPath] = m;
    });
  }

  $('loading-state').style.display = 'none';

  if (!photos.length) {
    $('empty-state').style.display = 'flex';
    await updateFolders();
    return;
  }

  $('photo-grid').style.display = state.viewMode === 'grid' ? 'grid' : 'flex';
  await updateFolders();
  applyFiltersAndRender();
}

// ─── Folders Sidebar ─────────────────────────────────────────────────────────
async function updateFolders() {
  const list = $('folders-list');
  list.innerHTML = '';

  // Get all folders from filesystem
  let allFolders = [];
  if (state.currentFolder) {
    allFolders = await pv.listFolders(state.currentFolder);
  }

  // Also get folders with photos
  const dirsWithPhotos = [...new Set(state.allPhotos.map(p => p.dir))].filter(d => d !== '.');

  // Merge: use all folders, mark which have photos
  const folderSet = new Map();
  dirsWithPhotos.forEach(d => folderSet.set(d, true));
  allFolders.forEach(f => {
    if (!folderSet.has(f.name)) folderSet.set(f.name, false);
  });

  if (folderSet.size === 0) return;

  // "Root" folder
  const root = makeFilterBtn('📁', '.', 'root');
  list.appendChild(root);

  // Add all folders
  folderSet.forEach((hasPhotos, folderName) => {
    const btn = makeFilterBtn('📂', folderName, folderName);
    list.appendChild(btn);
  });
}

function makeFilterBtn(icon, label, value) {
  const btn = document.createElement('button');
  btn.className = 'folder-item';
  btn.innerHTML = `<span>${icon}</span><span>${label === '.' ? 'Корень' : label}</span>`;
  btn.addEventListener('click', () => {
    state.currentFolderFilter = value === state.currentFolderFilter ? null : value;
    document.querySelectorAll('.folder-item').forEach(b => b.classList.remove('active'));
    if (state.currentFolderFilter) btn.classList.add('active');
    applyFiltersAndRender();
  });
  return btn;
}

// ─── Filters ─────────────────────────────────────────────────────────────────
document.querySelectorAll('.sidebar-filter').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.sidebar-filter').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.currentFilter = btn.dataset.filter;
    applyFiltersAndRender();
  });
});

$('search-input').addEventListener('input', e => {
  state.searchQuery = e.target.value.toLowerCase();
  applyFiltersAndRender();
});

$('sort-select').addEventListener('change', e => {
  state.sortMode = e.target.value;
  applyFiltersAndRender();
});

$('thumb-size').addEventListener('input', e => {
  state.thumbSize = +e.target.value;
  document.documentElement.style.setProperty('--thumb-size', state.thumbSize + 'px');
});

function applyFiltersAndRender() {
  let photos = [...state.allPhotos];

  if (state.currentFilter === 'favorites') {
    photos = photos.filter(p => state.photoMeta[p.path]?.favorite === 1);
  }

  if (state.currentFolderFilter) {
    photos = photos.filter(p => {
      if (state.currentFolderFilter === 'root') return p.dir === '.';
      return p.dir === state.currentFolderFilter || p.dir.startsWith(state.currentFolderFilter + '/');
    });
  }

  if (state.searchQuery) {
    photos = photos.filter(p => {
      const name = (state.photoMeta[p.path]?.display_name || p.name).toLowerCase();
      return name.includes(state.searchQuery);
    });
  }

  // Sort
  const s = state.sortMode;
  photos.sort((a, b) => {
    if (s === 'date-desc') return new Date(b.mtime) - new Date(a.mtime);
    if (s === 'date-asc') return new Date(a.mtime) - new Date(b.mtime);
    const na = (state.photoMeta[a.path]?.display_name || a.name).toLowerCase();
    const nb = (state.photoMeta[b.path]?.display_name || b.name).toLowerCase();
    if (s === 'name-asc') return na.localeCompare(nb);
    if (s === 'name-desc') return nb.localeCompare(na);
    if (s === 'size-desc') return b.size - a.size;
    return 0;
  });

  state.filteredPhotos = photos;
  state.displayedPhotoCount = 0;

  // Update counts
  $('count-all').textContent = state.allPhotos.length;
  $('count-fav').textContent = state.allPhotos.filter(p => state.photoMeta[p.path]?.favorite === 1).length;

  renderGallery();
  setupScrollListener();
}

// ─── Gallery Render ───────────────────────────────────────────────────────────
const imageCache = new Map();
let scrollListener = null;

function renderGallery() {
  const grid = $('photo-grid');
  grid.innerHTML = '';
  grid.className = 'photo-grid' + (state.viewMode === 'list' ? ' list-view' : '');

  if (!state.filteredPhotos.length) {
    grid.style.display = 'none';
    $('empty-state').style.display = 'flex';
    $('progress-bar-container').style.display = 'none';
    
    // Show "Add to folder" button if folder is selected and it's empty
    const addBtn = $('empty-add-to-folder');
    const titleEl = $('empty-title');
    const descEl = $('empty-description');
    
    if (state.currentFolderFilter && state.filteredPhotos.length === 0) {
      // Folder selected but empty
      titleEl.textContent = 'Папка пуста';
      descEl.textContent = 'В выбранной папке нет фотографий. Вы можете добавить их здесь.';
      addBtn.style.display = 'inline-block';
    } else {
      // No folder selected or no matches
      titleEl.textContent = 'Нет фотографий';
      descEl.textContent = 'Подключите флешку или диск, либо откройте папку с фотографиями';
      addBtn.style.display = 'none';
    }
    
    updateSelectionBar();
    return;
  }

  grid.style.display = state.viewMode === 'grid' ? 'grid' : 'flex';
  $('empty-state').style.display = 'none';

  // Load first batch if needed
  if (state.displayedPhotoCount === 0) {
    loadMorePhotos();
  } else {
    // Render only displayed photos
    state.loadedThumbs = 0;
    state.totalThumbs = state.displayedPhotos.length;
    updateProgressBar();

    state.displayedPhotos.forEach((photo, idx) => {
      const card = createPhotoCard(photo, idx);
      grid.appendChild(card);
    });

    updateSelectionBar();
  }
}

function loadMorePhotos() {
  if (state.isLoadingMore) return;
  state.isLoadingMore = true;

  const startIdx = state.displayedPhotoCount;
  const endIdx = Math.min(startIdx + state.photosPerPage, state.filteredPhotos.length);
  
  const newPhotos = state.filteredPhotos.slice(startIdx, endIdx);
  state.displayedPhotos.push(...newPhotos);
  state.displayedPhotoCount = endIdx;

  const grid = $('photo-grid');
  state.loadedThumbs = 0;
  state.totalThumbs = newPhotos.length;
  updateProgressBar();

  newPhotos.forEach((photo, idx) => {
    const card = createPhotoCard(photo, startIdx + idx);
    grid.appendChild(card);
  });

  updateSelectionBar();
  state.isLoadingMore = false;
}

function setupScrollListener() {
  const grid = $('photo-grid');
  
  // Remove old listener
  if (scrollListener) {
    grid.removeEventListener('scroll', scrollListener);
  }

  scrollListener = () => {
    // Check if scrolled near bottom
    const scrollPercentage = (grid.scrollTop + grid.clientHeight) / grid.scrollHeight;
    
    if (scrollPercentage > 0.8 && state.displayedPhotoCount < state.filteredPhotos.length) {
      loadMorePhotos();
    }
  };

  grid.addEventListener('scroll', scrollListener);
}

// ─── Progress Bar ──────────────────────────────────────────────────────────
function updateProgressBar() {
  const total = state.totalThumbs;
  if (total === 0) {
    $('progress-bar-container').style.display = 'none';
    return;
  }

  const loaded = state.loadedThumbs;
  const percent = Math.round((loaded / total) * 100);
  
  $('progress-bar-container').style.display = 'flex';
  $('progress-bar-fill').style.width = percent + '%';
  $('progress-text').textContent = `Загрузка: ${loaded}/${total}`;

  // Скрыть когда все загруженные
  if (loaded >= total) {
    setTimeout(() => {
      if (state.loadedThumbs >= state.totalThumbs) {
        $('progress-bar-container').style.display = 'none';
      }
    }, 800);
  }
}

function incrementProgress() {
  state.loadedThumbs++;
  updateProgressBar();
}

function createPhotoCard(photo, idx) {
  const meta = state.photoMeta[photo.path] || {};
  const displayName = meta.display_name || photo.name;
  const isFav = meta.favorite === 1;
  const isSelected = state.selectedPaths.has(photo.path);

  const card = document.createElement('div');
  card.className = 'photo-card' + (isSelected ? ' selected' : '');
  card.dataset.path = photo.path;
  card.dataset.idx = idx;

  const size = formatSize(photo.size);
  const date = new Date(photo.mtime).toLocaleDateString('ru-RU');

  if (state.viewMode === 'list') {
    card.innerHTML = `
      <div class="select-checkbox"></div>
      <img src="" alt="${displayName}" loading="lazy" />
      <div class="photo-card-text">
        <div class="photo-card-name">${escHtml(displayName)}</div>
        <div class="photo-card-meta">${size} · ${date} · ${photo.dir}</div>
      </div>
      <div class="photo-card-actions">
        <button class="card-action-btn ${isFav ? 'favorited' : ''}" data-action="fav" title="Избранное">${isFav ? '♥' : '♡'}</button>
        <button class="card-action-btn" data-action="rename" title="Переименовать">✎</button>
      </div>
    `;
  } else {
    card.innerHTML = `
      <div class="select-checkbox"></div>
      <div class="photo-loading"><div class="spinner"></div></div>
      <img src="" alt="${displayName}" loading="lazy" style="opacity:0" />
      <div class="photo-card-overlay">
        <div class="photo-card-name">${escHtml(displayName)}</div>
        <div class="photo-card-meta">${size}</div>
      </div>
      <div class="photo-card-actions">
        <button class="card-action-btn ${isFav ? 'favorited' : ''}" data-action="fav" title="Избранное">${isFav ? '♥' : '♡'}</button>
        <button class="card-action-btn" data-action="rename" title="Переименовать">✎</button>
      </div>
    `;
  }

  // Lazy load image
  const img = card.querySelector('img');
  loadThumbnail(photo.path, img);

  // Click handlers
  card.addEventListener('click', e => {
    if (e.target.closest('[data-action]') || e.target.closest('.select-checkbox')) return;
    if (state.selectedPaths.size > 0) {
      toggleSelect(photo.path);
    } else {
      openLightbox(idx);
    }
  });

  card.querySelector('.select-checkbox').addEventListener('click', e => {
    e.stopPropagation();
    toggleSelect(photo.path);
  });

  card.addEventListener('contextmenu', e => {
    e.preventDefault();
    toggleSelect(photo.path);
  });

  card.querySelector('[data-action="fav"]')?.addEventListener('click', async e => {
    e.stopPropagation();
    await toggleFavorite(photo);
  });

  card.querySelector('[data-action="rename"]')?.addEventListener('click', e => {
    e.stopPropagation();
    openRenameModal([photo.path]);
  });

  return card;
}

async function loadThumbnail(filePath, img) {
  if (imageCache.has(filePath)) {
    const src = imageCache.get(filePath);
    applyImage(img, src);
    return;
  }

  // Intersection observer for lazy loading
  const observer = new IntersectionObserver(async entries => {
    if (!entries[0].isIntersecting) return;
    observer.disconnect();

    try {
      const src = await pv.readImage(filePath);
      if (src) {
        imageCache.set(filePath, src);
        applyImage(img, src);
      }
    } catch {}
  }, { rootMargin: '200px' });

  observer.observe(img);
}

function applyImage(img, src) {
  img.onload = () => {
    img.style.opacity = '1';
    const loading = img.parentElement.querySelector('.photo-loading');
    if (loading) loading.remove();
    incrementProgress();
  };
  img.src = src;
}

// ─── Selection ────────────────────────────────────────────────────────────────
function toggleSelect(path) {
  if (state.selectedPaths.has(path)) {
    state.selectedPaths.delete(path);
  } else {
    state.selectedPaths.add(path);
  }
  const card = document.querySelector(`.photo-card[data-path="${CSS.escape(path)}"]`);
  if (card) card.classList.toggle('selected', state.selectedPaths.has(path));
  updateSelectionBar();
}

function clearSelection() {
  state.selectedPaths.clear();
  document.querySelectorAll('.photo-card.selected').forEach(c => c.classList.remove('selected'));
  updateSelectionBar();
}

function updateSelectionBar() {
  const bar = $('selection-bar');
  if (state.selectedPaths.size > 0) {
    bar.style.display = 'flex';
    $('sel-count').textContent = `${state.selectedPaths.size} выбрано`;
  } else {
    bar.style.display = 'none';
  }
}

$('sel-cancel').addEventListener('click', clearSelection);
$('sel-delete').addEventListener('click', async () => {
  if (!confirm(`Удалить ${state.selectedPaths.size} фото?`)) return;
  await pv.deleteFiles([...state.selectedPaths]);
  state.allPhotos = state.allPhotos.filter(p => !state.selectedPaths.has(p.path));
  state.selectedPaths.forEach(p => imageCache.delete(p));
  clearSelection();
  applyFiltersAndRender();
  notify('Удалено', 'success');
});

$('sel-rename').addEventListener('click', () => {
  openRenameModal([...state.selectedPaths]);
});

$('sel-move').addEventListener('click', () => {
  openMoveModal([...state.selectedPaths]);
});

// ─── Rename ───────────────────────────────────────────────────────────────────
let renameTargets = [];

function openRenameModal(paths) {
  renameTargets = paths;
  const first = state.allPhotos.find(p => p.path === paths[0]);
  const meta = state.photoMeta[paths[0]] || {};
  $('rename-input').value = meta.display_name || (first ? first.name : '');
  $('modal-rename').style.display = 'flex';
  $('rename-input').focus();
  $('rename-input').select();
}

$('rename-cancel').addEventListener('click', () => $('modal-rename').style.display = 'none');

$('rename-confirm').addEventListener('click', async () => {
  const newName = $('rename-input').value.trim();
  if (!newName) return;

  if (renameTargets.length === 1) {
    const path = renameTargets[0];
    // Save display name in meta
    if (state.user && state.currentDrive) {
      await pv.savePhotoMeta({
        userId: state.user.id,
        driveSerial: state.currentDrive,
        originalPath: path,
        displayName: newName,
      });
      if (!state.photoMeta[path]) state.photoMeta[path] = {};
      state.photoMeta[path].display_name = newName;
    }

    // Also rename actual file
    const res = await pv.renameFile(path, newName);
    if (res.success) {
      // Update path in allPhotos
      const photo = state.allPhotos.find(p => p.path === path);
      if (photo) {
        imageCache.delete(photo.path);
        photo.path = res.newPath;
        photo.name = newName;
      }
      notify('Переименовано', 'success');
    } else {
      // File rename failed but display name saved
      notify('Имя сохранено', 'success');
    }
  }

  $('modal-rename').style.display = 'none';
  clearSelection();
  applyFiltersAndRender();
});

$('rename-input').addEventListener('keydown', e => { if (e.key === 'Enter') $('rename-confirm').click(); });

// ─── Move ─────────────────────────────────────────────────────────────────────
let moveTargets = [];

async function openMoveModal(paths) {
  moveTargets = paths;
  const list = $('move-folders-list');
  list.innerHTML = '<div style="color:var(--text3);font-size:13px;padding:4px">Загрузка...</div>';
  $('modal-move').style.display = 'flex';

  const folder = state.currentFolder;
  if (!folder) {
    list.innerHTML = '<div style="color:var(--text3);font-size:13px;padding:4px">Папка не выбрана</div>';
    return;
  }

  const folders = await pv.listFolders(folder);
  list.innerHTML = '';

  if (!folders.length) {
    list.innerHTML = '<div style="color:var(--text3);font-size:13px;padding:4px">Нет вложенных папок</div>';
    return;
  }

  folders.forEach(f => {
    const item = document.createElement('button');
    item.className = 'move-folder-item';
    item.innerHTML = `📂 ${f.name}`;
    item.addEventListener('click', async () => {
      const results = await pv.moveFiles(moveTargets, f.path);
      const moved = results.filter(r => r.success).length;
      notify(`Перемещено ${moved} фото`, 'success');

      // Update state
      results.filter(r => r.success).forEach(r => {
        const photo = state.allPhotos.find(p => p.path === r.src);
        if (photo) {
          imageCache.delete(photo.path);
          photo.path = r.dest;
          photo.dir = f.name;
        }
      });

      $('modal-move').style.display = 'none';
      clearSelection();
      await updateFolders();
      applyFiltersAndRender();
    });
    list.appendChild(item);
  });
}

$('move-cancel').addEventListener('click', () => $('modal-move').style.display = 'none');
$('move-new-folder').addEventListener('click', () => {
  $('modal-move').style.display = 'none';
  openNewFolderModal(true);
});

// ─── New Folder ───────────────────────────────────────────────────────────────
let newFolderAfterMove = false;

function openNewFolderModal(afterMove = false) {
  newFolderAfterMove = afterMove;
  $('new-folder-input').value = '';
  $('modal-new-folder').style.display = 'flex';
  $('new-folder-input').focus();
}

$('btn-new-folder').addEventListener('click', () => openNewFolderModal(false));
$('new-folder-cancel').addEventListener('click', () => $('modal-new-folder').style.display = 'none');

$('new-folder-confirm').addEventListener('click', async () => {
  const name = $('new-folder-input').value.trim();
  if (!name || !state.currentFolder) return;

  const { sep } = { sep: '/' }; // path separator handled by main process
  const folderPath = state.currentFolder + '\\' + name;
  const res = await pv.createFolder(folderPath);

  if (res.success) {
    notify(`Папка "${name}" создана`, 'success');
    $('modal-new-folder').style.display = 'none';
    if (newFolderAfterMove && moveTargets.length) {
      const results = await pv.moveFiles(moveTargets, folderPath);
      const moved = results.filter(r => r.success).length;
      notify(`Перемещено ${moved} фото в "${name}"`, 'success');
      results.filter(r => r.success).forEach(r => {
        const photo = state.allPhotos.find(p => p.path === r.src);
        if (photo) {
          imageCache.delete(photo.path);
          photo.path = r.dest;
          photo.dir = name;
        }
      });
      clearSelection();
    }
    await updateFolders();
    applyFiltersAndRender();
  } else {
    notify('Ошибка: ' + res.error, 'error');
  }
});

$('new-folder-input').addEventListener('keydown', e => { if (e.key === 'Enter') $('new-folder-confirm').click(); });

// ─── Favorites ────────────────────────────────────────────────────────────────
async function toggleFavorite(photo) {
  if (!state.user || !state.currentDrive) { notify('Войдите в аккаунт', 'info'); return; }
  const meta = state.photoMeta[photo.path] || {};
  const newVal = meta.favorite === 1 ? 0 : 1;
  await pv.savePhotoMeta({
    userId: state.user.id,
    driveSerial: state.currentDrive,
    originalPath: photo.path,
    favorite: newVal,
  });
  if (!state.photoMeta[photo.path]) state.photoMeta[photo.path] = {};
  state.photoMeta[photo.path].favorite = newVal;
  applyFiltersAndRender();
}

// ─── View Toggle ──────────────────────────────────────────────────────────────
$('view-grid').addEventListener('click', () => {
  state.viewMode = 'grid';
  $('view-grid').classList.add('active');
  $('view-list').classList.remove('active');
  renderGallery();
});

$('view-list').addEventListener('click', () => {
  state.viewMode = 'list';
  $('view-list').classList.add('active');
  $('view-grid').classList.remove('active');
  renderGallery();
});

// ─── Lightbox ─────────────────────────────────────────────────────────────────
function openLightbox(idx) {
  state.lbIndex = idx;
  $('lightbox').style.display = 'flex';
  loadLightboxImage(idx);
  document.addEventListener('keydown', lbKeyHandler);
}

function closeLightbox() {
  $('lightbox').style.display = 'none';
  document.removeEventListener('keydown', lbKeyHandler);
  $('lb-img').src = '';
}

async function loadLightboxImage(idx) {
  // Ensure the photo is loaded
  if (idx >= state.displayedPhotoCount && idx < state.filteredPhotos.length) {
    loadMorePhotos();
  }

  const photo = state.displayedPhotos[idx];
  if (!photo) return;

  const meta = state.photoMeta[photo.path] || {};
  const displayName = meta.display_name || photo.name;

  $('lb-name').textContent = displayName;
  $('lb-meta').textContent = `${formatSize(photo.size)} · ${new Date(photo.mtime).toLocaleDateString('ru-RU')} · ${photo.dir}`;
  $('lb-img').style.opacity = '0';
  $('lb-spinner').style.display = 'block';
  $('lb-favorite').className = 'lb-btn' + (meta.favorite === 1 ? ' favorited' : '');
  $('lb-favorite').textContent = meta.favorite === 1 ? '♥' : '♡';

  try {
    const src = await pv.readImageFull(photo.path);
    if (src) {
      $('lb-img').onload = () => {
        $('lb-img').style.opacity = '1';
        $('lb-spinner').style.display = 'none';
      };
      $('lb-img').src = src;
    }
  } catch { $('lb-spinner').style.display = 'none'; }
}

function lbKeyHandler(e) {
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowRight') lbNext();
  if (e.key === 'ArrowLeft') lbPrev();
}

function lbNext() {
  if (state.lbIndex < state.filteredPhotos.length - 1) {
    state.lbIndex++;
    loadLightboxImage(state.lbIndex);
  }
}

function lbPrev() {
  if (state.lbIndex > 0) {
    state.lbIndex--;
    loadLightboxImage(state.lbIndex);
  }
}

$('lb-close').addEventListener('click', closeLightbox);
$('lb-backdrop').addEventListener('click', closeLightbox);
$('lb-next').addEventListener('click', lbNext);
$('lb-prev').addEventListener('click', lbPrev);

$('lb-favorite').addEventListener('click', async () => {
  const photo = state.displayedPhotos[state.lbIndex];
  if (photo) {
    await toggleFavorite(photo);
    const meta = state.photoMeta[photo.path] || {};
    $('lb-favorite').className = 'lb-btn' + (meta.favorite === 1 ? ' favorited' : '');
    $('lb-favorite').textContent = meta.favorite === 1 ? '♥' : '♡';
  }
});

$('lb-rename').addEventListener('click', () => {
  const photo = state.displayedPhotos[state.lbIndex];
  if (photo) {
    closeLightbox();
    openRenameModal([photo.path]);
  }
});

$('lb-open-system').addEventListener('click', () => {
  const photo = state.displayedPhotos[state.lbIndex];
  if (photo) pv.openFile(photo.path);
});

// ─── Helpers ──────────────────────────────────────────────────────────────────
function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ─── Web Server ───────────────────────────────────────────────────────────────
let serverRunning = false;

$('btn-web-server').addEventListener('click', async () => {
  if (serverRunning) {
    // Show modal with server info
    showServerModal();
  } else {
    // Start server
    if (!state.currentFolder) {
      notify('Выберите папку для сервера', 'error');
      return;
    }
    await startServer(state.currentFolder);
  }
});

async function startServer(folderPath) {
  $('btn-web-server').disabled = true;
  notify('Запуск сервера...', 'info');
  
  try {
    const res = await pv.startWebServer({ folderPath });
    if (res.success) {
      serverRunning = true;
      $('btn-web-server').classList.add('server-active');
      notify('✓ Сервер запущен!', 'success');
      setTimeout(() => showServerModal(), 500);
    } else {
      notify('Ошибка: ' + res.error, 'error');
    }
  } catch (e) {
    notify('Ошибка: ' + e.message, 'error');
  } finally {
    $('btn-web-server').disabled = false;
  }
}

function showServerModal() {
  const modal = $('modal-web-server');
  const contentEl = $('server-info-display');
  const urlTextEl = $('server-url-text');
  
  // Get server status
  pv.getWebServerStatus().then(status => {
    if (status.running && status.url) {
      contentEl.textContent = status.url;
      urlTextEl.textContent = 'Откройте эту ссылку на другом устройстве:';
      
      $('server-copy-url').onclick = () => {
        navigator.clipboard.writeText(status.url).then(() => {
          notify('✓ Ссылка скопирована', 'success');
        });
      };
      
      $('server-stop-btn').onclick = async () => {
        const res = await pv.stopWebServer();
        if (res.success) {
          serverRunning = false;
          $('btn-web-server').classList.remove('server-active');
          notify('✓ Сервер остановлен', 'success');
          modal.style.display = 'none';
        }
      };
    }
  });
  
  modal.style.display = 'flex';
}

$('server-modal-close').addEventListener('click', () => {
  $('modal-web-server').style.display = 'none';
});

$('modal-web-server').addEventListener('click', (e) => {
  if (e.target.id === 'modal-web-server') {
    e.target.style.display = 'none';
  }
});

// ─── Init ─────────────────────────────────────────────────────────────────────
showScreen('auth-screen');
