const { app, BrowserWindow, session, shell, ipcMain } = require('electron');
const path = require('path');
const http = require('http');
const net = require('net');
const { fork } = require('child_process');

let mainWindow = null;
let serverProcess = null;
let activePort = 3000;

function findFreePort(startPort = 3450) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => resolve(findFreePort(startPort + 1)));
    srv.listen(startPort, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function waitForHealth(port, timeoutMs = 15000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const probe = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() - startedAt > timeoutMs) {
          reject(new Error('Server health check timed out'));
        } else {
          setTimeout(probe, 250);
        }
      });
      req.on('error', () => {
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error('Local server did not respond in time'));
        } else {
          setTimeout(probe, 250);
        }
      });
    };
    probe();
  });
}

async function startEmbeddedBackend() {
  activePort = await findFreePort(3450);
  const rootDir = path.join(__dirname, '..');
  const serverEntry = path.join(rootDir, 'dist', 'server.cjs');

  serverProcess = fork(serverEntry, [], {
    cwd: rootDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: String(activePort),
      DEFAULT_APP_PORT: String(activePort),
      SHOGIRT_LOCAL_ONLY: 'true',
      SHOGIRT_DESKTOP: 'true',
      SHOGIRT_USER_DATA: app.getPath('userData'),
    },
    stdio: 'pipe',
  });

  serverProcess.on('error', (err) => {
    console.error('Embedded backend error:', err);
  });

  await waitForHealth(activePort);
  return activePort;
}

function isAllowedAuthPopupUrl(rawUrl, port) {
  if (!rawUrl || rawUrl === 'about:blank') return true;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.origin === `http://localhost:${port}` ||
      parsed.origin === `http://127.0.0.1:${port}`
    ) {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host === 'apis.google.com' ||
      host === 'myaccount.google.com' ||
      host === 'consent.google.com' ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.web.app') ||
      host.endsWith('.googleusercontent.com')
    );
  } catch {
    return false;
  }
}

function createWindow(port) {
  const iconPath = path.join(__dirname, '..', 'public', 'desktop-icon.png');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'Shogirt ERP',
    icon: iconPath,
    backgroundColor: '#020617',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Allow camera access for QR scanner inside desktop app
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = ['media', 'camera', 'notifications', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  // Handle Google OAuth / Firebase Auth popups cleanly inside Electron so window.opener stays intact
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopupUrl(url, port)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 540,
          height: 700,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
          },
        },
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.loadURL(`http://localhost:${port}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('shogirt:get-desktop-info', () => ({
  isElectron: true,
  appVersion: app.getVersion(),
  platform: process.platform,
  port: activePort,
}));

ipcMain.handle('shogirt:open-external', (_event, targetUrl) => {
  if (typeof targetUrl === 'string' && /^https?:\/\//i.test(targetUrl)) {
    return shell.openExternal(targetUrl);
  }
  return false;
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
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
      // Remove Electron/<ver> token from User-Agent so Google OAuth accepts sign-in popups
      const defaultUa = session.defaultSession.getUserAgent();
      session.defaultSession.setUserAgent(defaultUa.replace(/\s*Electron\/[^\s]+/gi, ''));
      const port = await startEmbeddedBackend();
      createWindow(port);
    } catch (err) {
      console.error('Failed to start Shogirt ERP Desktop:', err);
      app.quit();
    }
  });
}

app.on('window-all-closed', () => {
  if (serverProcess) {
    try {
      serverProcess.kill();
    } catch {
      // ignore
    }
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
