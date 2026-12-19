const { app, BrowserWindow, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');

let serverProcess = null;
let mainWindow = null;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 3001;
      probe.close(() => resolve(port));
    });
  });
}

function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() - start > timeoutMs) {
          reject(new Error(`Servidor respondió con estado ${res.statusCode}`));
        } else {
          setTimeout(check, 250);
        }
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error('Tiempo agotado esperando servidor local de app-programacion.'));
        } else {
          setTimeout(check, 250);
        }
      });
    };
    check();
  });
}

function resolveBundledPath(relativePath) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, relativePath);
  }
  return path.join(__dirname, '..', relativePath);
}

function stopServer() {
  if (serverProcess && !serverProcess.killed) {
    try {
      serverProcess.kill();
    } catch {
      // ignore
    }
    serverProcess = null;
  }
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#0A0E14',
    title: 'app-programacion',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      const port = await findFreePort();
      const serverEntry = resolveBundledPath(path.join('dist-server', 'server.cjs'));
      const distDir = resolveBundledPath('dist');
      // Shared folder with Panalcore so both apps connect exclusively through .panal/
      const sharedPanalRoot = path.join(app.getPath('appData'), 'Panalcore');

      if (!fs.existsSync(serverEntry)) {
        throw new Error(`No se encontró el servidor compilado en: ${serverEntry}`);
      }

      fs.mkdirSync(sharedPanalRoot, { recursive: true });

      serverProcess = spawn(process.execPath, [serverEntry], {
        cwd: sharedPanalRoot,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          NODE_ENV: 'production',
          PORT: String(port),
          PANAL_DATA_DIR: sharedPanalRoot,
          PANAL_DIST_DIR: distDir,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      serverProcess.stderr?.on('data', (chunk) => {
        console.error('[app-programacion server]', chunk.toString());
      });

      await waitForServer(`http://127.0.0.1:${port}/api/health`);
      createWindow(port);
    } catch (err) {
      dialog.showErrorBox(
        'Error iniciando app-programacion',
        err instanceof Error ? err.message : String(err)
      );
      stopServer();
      app.quit();
    }
  });

  app.on('before-quit', stopServer);
  app.on('window-all-closed', () => {
    stopServer();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
