const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const os = require('os');
const sharp = require('sharp');

let mainWindow = null;
let connectedDrives = new Set();
let driveWatcher = null;
let webServer = null;
let webServerPort = 3000;

// Supported image extensions (removed hardcoded list - now supports all files)
const IMAGE_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.tiff', '.heic', '.avif',
  '.ico', '.svg', '.svgz', '.dds', '.icns', '.jp2', '.j2k', '.jpf', '.jpx',
  '.jpm', '.mj2', '.pbm', '.pgm', '.ppm', '.pnm', '.pfm', '.pcx', '.psd',
  '.psb', '.xcf', '.xbm', '.xpm', '.ras', '.tga', '.icb', '.vda', '.vst',
  '.pix', '.exif', '.raw', '.arw', '.cr2', '.crw', '.dng', '.erf', '.mrw',
  '.nef', '.nrw', '.raf', '.rw2', '.rwl', '.srw', '.x3f', '.orf', '.dcs',
  '.dcr', '.dcp', '.k25', '.kdc', '.mos', '.pef', '.sr2', '.srf', '.eip',
  '.iiq', '.3fr', '.cine', '.ia', '.rwz', '.crx', '.bay', '.ciff', '.cap',
  '.dii', '.djvu', '.eps', '.epsf', '.epsi', '.jfif', '.jpe', '.jp1', '.jp2k'
]);

// ─── Get Local IP Address ──────────────────────────────────────────────────────
function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

// ─── Web Server Functions ──────────────────────────────────────────────────────
let serverState = {
  currentFolder: null,
  isRunning: false,
};

function startWebServer(folderPath) {
  return new Promise((resolve, reject) => {
    if (webServer) {
      resolve({ running: true, port: webServerPort, ip: getLocalIP() });
      return;
    }

    const appExpress = express();
    const storage = multer.diskStorage({
      destination: (req, file, cb) => {
        if (!folderPath || !fs.existsSync(folderPath)) {
          return cb(new Error('Invalid folder'));
        }
        cb(null, folderPath);
      },
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname);
        const name = path.basename(file.originalname, ext);
        const ts = Date.now();
        cb(null, `${name}_${ts}${ext}`);
      },
    });
    const upload = multer({
      storage,
      fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (IMAGE_EXTENSIONS.has(ext)) {
          cb(null, true);
        } else {
          cb(new Error('Invalid file type'));
        }
      },
    });

    serverState.currentFolder = folderPath;
    serverState.isRunning = true;

    // Serve web UI
    appExpress.get('/', (req, res) => {
      res.sendFile(path.join(__dirname, 'server-ui.html'));
    });

    // Serve static assets
    appExpress.use(express.static(path.join(__dirname, 'public')));

    // List photos API
    appExpress.get('/api/photos', (req, res) => {
      const photos = [];
      try {
        const files = fs.readdirSync(folderPath);
        for (const file of files) {
          const fullPath = path.join(folderPath, file);
          const stat = fs.statSync(fullPath);
          if (stat.isFile() && IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase())) {
            photos.push({
              id: Buffer.from(fullPath).toString('base64'),
              name: file,
              size: stat.size,
              mtime: stat.mtime.toISOString(),
            });
          }
        }
      } catch (e) {
        return res.status(500).json({ error: e.message });
      }
      res.json(photos);
    });

    // Download photo API
    appExpress.get('/api/photo/:id', (req, res) => {
      try {
        const filePath = Buffer.from(req.params.id, 'base64').toString();
        if (!filePath.startsWith(folderPath)) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        if (!fs.existsSync(filePath)) {
          return res.status(404).json({ error: 'Not found' });
        }
        res.download(filePath);
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });

    // Upload photo API
    appExpress.post('/api/upload', upload.single('photo'), (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }
      res.json({
        success: true,
        file: { name: req.file.filename, size: req.file.size },
      });
    });

    webServer = appExpress.listen(webServerPort, '0.0.0.0', () => {
      const localIP = getLocalIP();
      resolve({
        running: true,
        port: webServerPort,
        ip: localIP,
        url: `http://${localIP}:${webServerPort}`,
      });
    });

    webServer.on('error', (err) => {
      reject(err);
    });
  });
}

function stopWebServer() {
  return new Promise((resolve) => {
    if (webServer) {
      webServer.close(() => {
        webServer = null;
        serverState.isRunning = false;
        serverState.currentFolder = null;
        resolve({ success: true });
      });
    } else {
      resolve({ success: true });
    }
  });
}

// ─── Simple JSON Database (no native deps) ────────────────────────────────────
class JsonDB {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { users: [], driveCfg: [], photoMeta: [], lastUserId: null };
    this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        this.data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      }
    } catch { this.data = { users: [], driveCfg: [], photoMeta: [], lastUserId: null }; }
  }

  _save() {
    try { fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2)); } catch {}
  }

  // Users
  findUser(username) { return this.data.users.find(u => u.username === username); }
  findUserById(id) { return this.data.users.find(u => u.id === id); }
  addUser(username, passwordHash) {
    if (this.findUser(username)) return null;
    const user = { id: Date.now(), username, password_hash: passwordHash, avatar_color: '#7c6ef5' };
    this.data.users.push(user);
    this._save();
    return user;
  }
  
  setLastUserId(id) {
    this.data.lastUserId = id;
    this._save();
  }
  getLastUserId() {
    return this.data.lastUserId;
  }
  clearLastUserId() {
    this.data.lastUserId = null;
    this._save();
  }

  // Drive configs
  saveDriveConfig(userId, driveSerial, driveLabel, rootFolder) {
    const idx = this.data.driveCfg.findIndex(d => d.user_id === userId && d.drive_serial === driveSerial);
    const cfg = { user_id: userId, drive_serial: driveSerial, drive_label: driveLabel, root_folder: rootFolder };
    if (idx >= 0) this.data.driveCfg[idx] = cfg;
    else this.data.driveCfg.push(cfg);
    this._save();
  }
  getDriveConfig(userId, driveSerial) {
    return this.data.driveCfg.find(d => d.user_id === userId && d.drive_serial === driveSerial) || null;
  }

  // Photo meta
  savePhotoMeta(userId, driveSerial, originalPath, displayName, folderTag, favorite) {
    const key = `${userId}__${driveSerial}__${originalPath}`;
    const idx = this.data.photoMeta.findIndex(m => m._key === key);
    const existing = idx >= 0 ? this.data.photoMeta[idx] : {};
    const rec = {
      ...existing,
      _key: key,
      user_id: userId,
      drive_serial: driveSerial,
      original_path: originalPath,
      display_name: displayName !== undefined ? displayName : existing.display_name,
      folder_tag: folderTag !== undefined ? folderTag : existing.folder_tag,
      favorite: favorite !== undefined && favorite !== null ? favorite : (existing.favorite || 0),
    };
    if (idx >= 0) this.data.photoMeta[idx] = rec;
    else this.data.photoMeta.push(rec);
    this._save();
  }
  getAllPhotoMeta(userId, driveSerial) {
    return this.data.photoMeta.filter(m => m.user_id === userId && m.drive_serial === driveSerial);
  }
}

let db = null;

// ─── Window ────────────────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600,
    frame: false, backgroundColor: '#0c0c10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    show: false,
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; if (driveWatcher) driveWatcher(); });
}

// ─── Drive Detection ──────────────────────────────────────────────────────────
function getDrives() {
  const drives = [];
  if (process.platform === 'win32') {
    for (let c = 65; c <= 90; c++) {
      const letter = String.fromCharCode(c) + ':\\';
      try { fs.accessSync(letter); drives.push({ path: letter, label: String.fromCharCode(c) + ':' }); } catch {}
    }
  } else {
    const base = process.platform === 'darwin' ? '/Volumes' : '/media';
    try {
      fs.readdirSync(base).forEach(e => drives.push({ path: path.join(base, e), label: e }));
    } catch {}
  }
  return drives;
}

function startDriveWatcher() {
  getDrives().forEach(d => connectedDrives.add(d.path));
  const id = setInterval(() => {
    const current = getDrives().map(d => d.path);
    const prev = [...connectedDrives];
    current.forEach(d => {
      if (!connectedDrives.has(d)) {
        connectedDrives.add(d);
        mainWindow?.webContents.send('drive-connected', { path: d, label: path.basename(d) || d });
      }
    });
    prev.forEach(d => {
      if (!current.includes(d)) {
        connectedDrives.delete(d);
        mainWindow?.webContents.send('drive-disconnected', { path: d });
      }
    });
  }, 2000);
  return () => clearInterval(id);
}

// ─── IPC ──────────────────────────────────────────────────────────────────────
ipcMain.on('window-minimize', () => mainWindow?.minimize());
ipcMain.on('window-maximize', () => mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize());
ipcMain.on('window-close', () => mainWindow?.close());

ipcMain.handle('get-drives', () => getDrives());

ipcMain.handle('select-folder', async () => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('scan-photos', async (_, folderPath) => {
  const results = [];
  function walk(dir, depth = 0) {
    if (depth > 6) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full, depth + 1); }
      else if (IMAGE_EXTENSIONS.has(path.extname(e.name).toLowerCase())) {
        try {
          const st = fs.statSync(full);
          results.push({ path: full, name: e.name, size: st.size, mtime: st.mtime.toISOString(), dir: path.relative(folderPath, dir) || '.' });
        } catch {}
      }
    }
  }
  walk(folderPath);
  return results;
});

// Create thumbnail cache directory
let thumbnailCacheDir = null;

function initThumbnailCache() {
  thumbnailCacheDir = path.join(app.getPath('userData'), 'thumbnails');
  if (!fs.existsSync(thumbnailCacheDir)) {
    fs.mkdirSync(thumbnailCacheDir, { recursive: true });
  }
}

// Generate cache key from file path and mtime
function getThumbnailCacheKey(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return Buffer.from(`${filePath}__${stat.mtime.getTime()}`).toString('base64').replace(/\+|\/|=/g, '-');
  } catch {
    return null;
  }
}

// Read image as optimized thumbnail for gallery view
ipcMain.handle('read-image', async (_, filePath) => {
  try {
    if (!thumbnailCacheDir) initThumbnailCache();
    
    const cacheKey = getThumbnailCacheKey(filePath);
    if (!cacheKey) return null;
    
    const cachePath = path.join(thumbnailCacheDir, `${cacheKey}.jpg`);
    
    // Return cached thumbnail if it exists
    if (fs.existsSync(cachePath)) {
      const buf = fs.readFileSync(cachePath);
      return `data:image/jpeg;base64,` + buf.toString('base64');
    }
    
    // Create thumbnail: 400px max size, 70% quality
    // HEIC files are processed with extra optimization
    const ext = path.extname(filePath).toLowerCase();
    let processor = sharp(filePath, { 
      animated: false,
      limitInputPixels: ext === '.heic' ? 50 * 50 : false
    });
    
    const thumbBuf = await processor
      .resize(400, 400, { fit: 'cover', withoutEnlargement: true })
      .jpeg({ quality: ext === '.heic' ? 55 : 70, progressive: true, mozjpeg: true })
      .toBuffer();
    
    // Save to cache
    fs.writeFileSync(cachePath, thumbBuf);
    
    return `data:image/jpeg;base64,` + thumbBuf.toString('base64');
  } catch {
    return null;
  }
});

// Read full image (for lightbox)
ipcMain.handle('read-image-full', async (_, filePath) => {
  try {
    const ext = path.extname(filePath).toLowerCase();
    
    // HEIC files: reduce resolution and quality for faster processing
    let processor = sharp(filePath, { animated: false });
    let resizeSize = 1200;
    let quality = 85;
    
    if (ext === '.heic') {
      resizeSize = 800;
      quality = 70;
    }
    
    const fullBuf = await processor
      .resize(resizeSize, resizeSize, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality, progressive: true, mozjpeg: true })
      .toBuffer();
    
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'jpeg' : (ext.replace('.', '') || 'jpeg');
    return `data:image/${mime};base64,` + fullBuf.toString('base64');
  } catch {
    return null;
  }
});

ipcMain.handle('rename-file', async (_, { oldPath, newName }) => {
  try {
    const dir = path.dirname(oldPath);
    const ext = path.extname(oldPath);
    const newPath = path.join(dir, newName.endsWith(ext) ? newName : newName + ext);
    fs.renameSync(oldPath, newPath);
    return { success: true, newPath };
  } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('create-folder', async (_, folderPath) => {
  try { fs.mkdirSync(folderPath, { recursive: true }); return { success: true }; }
  catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('move-files', async (_, { files, targetDir }) => {
  return files.map(f => {
    try {
      const dest = path.join(targetDir, path.basename(f));
      fs.renameSync(f, dest);
      return { src: f, dest, success: true };
    } catch (e) { return { src: f, success: false, error: e.message }; }
  });
});

ipcMain.handle('delete-files', async (_, files) => {
  for (const f of files) {
    try { await shell.trashItem(f); } catch { try { fs.unlinkSync(f); } catch {} }
  }
  return { success: true };
});

ipcMain.handle('open-file', async (_, filePath) => shell.openPath(filePath));

ipcMain.handle('list-folders', async (_, dirPath) => {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => ({ name: e.name, path: path.join(dirPath, e.name) }));
  } catch { return []; }
});

// ─── Auth ─────────────────────────────────────────────────────────────────────
ipcMain.handle('auth-register', async (_, { username, password }) => {
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync(password, 10);
  const user = db.addUser(username, hash);
  if (!user) return { success: false, error: 'Имя уже занято' };
  db.setLastUserId(user.id);
  return { success: true, user: { id: user.id, username: user.username, avatar_color: user.avatar_color } };
});

ipcMain.handle('auth-login', async (_, { username, password }) => {
  const bcrypt = require('bcryptjs');
  const user = db.findUser(username);
  if (!user) return { success: false, error: 'Пользователь не найден' };
  if (!bcrypt.compareSync(password, user.password_hash)) return { success: false, error: 'Неверный пароль' };
  db.setLastUserId(user.id);
  return { success: true, user: { id: user.id, username: user.username, avatar_color: user.avatar_color } };
});

ipcMain.handle('auth-get-last-user', async () => {
  const lastUserId = db.getLastUserId();
  if (!lastUserId) return { success: false };
  const user = db.findUserById(lastUserId);
  if (!user) {
    db.clearLastUserId();
    return { success: false };
  }
  return { success: true, user: { id: user.id, username: user.username, avatar_color: user.avatar_color } };
});

ipcMain.handle('auth-logout', async () => {
  db.clearLastUserId();
  return { success: true };
});

ipcMain.handle('save-drive-config', async (_, { userId, driveSerial, driveLabel, rootFolder }) => {
  db.saveDriveConfig(userId, driveSerial, driveLabel, rootFolder);
  return { success: true };
});

ipcMain.handle('get-drive-config', async (_, { userId, driveSerial }) => {
  return db.getDriveConfig(userId, driveSerial);
});

ipcMain.handle('save-photo-meta', async (_, { userId, driveSerial, originalPath, displayName, folderTag, favorite }) => {
  db.savePhotoMeta(userId, driveSerial, originalPath, displayName, folderTag, favorite);
  return { success: true };
});

ipcMain.handle('get-all-photo-meta', async (_, { userId, driveSerial }) => {
  return db.getAllPhotoMeta(userId, driveSerial);
});

// ─── Web Server IPC ───────────────────────────────────────────────────────────
ipcMain.handle('start-web-server', async (_, { folderPath }) => {
  try {
    const result = await startWebServer(folderPath);
    return { success: true, ...result };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('stop-web-server', async () => {
  try {
    const result = await stopWebServer();
    return { success: true, ...result };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-web-server-status', async () => {
  return {
    running: serverState.isRunning,
    port: webServerPort,
    ip: getLocalIP(),
    url: serverState.isRunning ? `http://${getLocalIP()}:${webServerPort}` : null,
  };
});

// ─── App ──────────────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  initThumbnailCache();
  const dbPath = path.join(app.getPath('userData'), 'photovault.json');
  db = new JsonDB(dbPath);
  createWindow();
  driveWatcher = startDriveWatcher();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
