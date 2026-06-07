const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Окно
  minimize:  () => ipcRenderer.send('window-minimize'),
  maximize:  () => ipcRenderer.send('window-maximize'),
  closeApp:  () => ipcRenderer.send('window-close'),

  // Диски и папки
  getDrives:       () => ipcRenderer.invoke('get-drives'),
  selectFolder:    () => ipcRenderer.invoke('select-folder'),
  onDriveConnected:    (cb) => ipcRenderer.on('drive-connected',    (_, d) => cb(d)),
  onDriveDisconnected: (cb) => ipcRenderer.on('drive-disconnected', (_, d) => cb(d)),

  // Файлы и папки
  scanPhotos:    (folder)        => ipcRenderer.invoke('scan-photos', folder),
  readImage:     (p)             => ipcRenderer.invoke('read-image', p),
  readImageFull: (p)             => ipcRenderer.invoke('read-image-full', p),
  renameFile:    (o, n)          => ipcRenderer.invoke('rename-file', { oldPath: o, newName: n }),
  createFolder:  (p)             => ipcRenderer.invoke('create-folder', p),
  moveFiles:     (files, target) => ipcRenderer.invoke('move-files', { files, targetDir: target }),
  deleteFiles:   (files)         => ipcRenderer.invoke('delete-files', files),
  openFile:      (p)             => ipcRenderer.invoke('open-file', p),
  listFolders:   (p)             => ipcRenderer.invoke('list-folders', p),

  // Аутентификация
  register:       (u, p)   => ipcRenderer.invoke('auth-register', { username: u, password: p }),
  login:          (u, p)   => ipcRenderer.invoke('auth-login',    { username: u, password: p }),
  getLastUser:    ()       => ipcRenderer.invoke('auth-get-last-user'),
  logout:         ()       => ipcRenderer.invoke('auth-logout'),

  // Настройки дисков
  saveDriveConfig: (cfg) => ipcRenderer.invoke('save-drive-config', cfg),
  getDriveConfig:  (cfg) => ipcRenderer.invoke('get-drive-config', cfg),

  // Метаданные фотографий
  savePhotoMeta:    (meta) => ipcRenderer.invoke('save-photo-meta', meta),
  getAllPhotoMeta:   (cfg)  => ipcRenderer.invoke('get-all-photo-meta', cfg),

  // Веб-сервер
  startWebServer:     (cfg) => ipcRenderer.invoke('start-web-server', cfg),
  stopWebServer:      ()    => ipcRenderer.invoke('stop-web-server'),
  getWebServerStatus: ()    => ipcRenderer.invoke('get-web-server-status'),
});
