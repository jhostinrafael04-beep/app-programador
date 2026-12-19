const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('panalDesktop', {
  platform: process.platform,
  runtime: 'electron-windows-x64',
  app: 'app-programacion',
});
