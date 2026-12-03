export interface DesktopVersionInfo {
  name: string;
  version: string;
  buildTimestamp: string | null;
  hasBuiltDist: boolean;
  hasExeInstaller: boolean;
  exeFileName: string | null;
  exeSizeBytes: number;
  localOnlyMode?: boolean;
  hostBinding?: string;
  releaseNotes: {
    uz: string[];
    ru: string[];
  };
}

export function sanitizeDesktopAppUrl(rawUrl: string | undefined | null, fallbackOrigin: string): string {
  const candidate = String(rawUrl || '').trim() || fallbackOrigin;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fallbackOrigin;
    }
    return parsed.origin;
  } catch {
    return fallbackOrigin;
  }
}

export function buildWindowsLauncherBat(targetOrigin: string): string {
  const safeUrl = sanitizeDesktopAppUrl(targetOrigin, 'http://localhost:3000');
  return [
    '@echo off',
    'title Shogirt ERP Desktop',
    'setlocal',
    `set "APP_URL=${safeUrl}/"`,
    '',
    'REM 1. Try Microsoft Edge standalone app mode (Windows 10/11 built-in)',
    'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (',
    '  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" --window-size=1440,900',
    '  exit /b 0',
    ')',
    'if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (',
    '  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" --window-size=1440,900',
    '  exit /b 0',
    ')',
    '',
    'REM 2. Try Google Chrome standalone app mode',
    'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (',
    '  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_URL%" --window-size=1440,900',
    '  exit /b 0',
    ')',
    'if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" (',
    '  start "" "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_URL%" --window-size=1440,900',
    '  exit /b 0',
    ')',
    '',
    'REM 3. Fallback to default browser',
    'start "" "%APP_URL%"',
    'exit /b 0',
    '',
  ].join('\r\n');
}

export function buildWindowsBuildExeBat(): string {
  return [
    '@echo off',
    'title Shogirt ERP - Build Windows .EXE',
    'cd /d "%~dp0"',
    'echo ======================================================',
    'echo   Shogirt ERP - Windows .EXE Yigish (Electron Builder)',
    'echo ======================================================',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    "  echo [XATO] Node.js topilmadi! https://nodejs.org saytidan LTS versiyasini o'rnating.",
    '  pause',
    '  exit /b 1',
    ')',
    "echo [1/3] Server kutubxonalarini o'rnatish...",
    'call npm install --omit=dev --no-audit --no-fund',
    'if errorlevel 1 (',
    '  echo [XATO] npm install bajarilmadi.',
    '  pause',
    '  exit /b 1',
    ')',
    "echo [2/3] Electron va electron-builder o'rnatish...",
    'call npm install --no-save -D electron electron-builder --no-audit --no-fund',
    'if errorlevel 1 (',
    "  echo [XATO] electron-builder o'rnatilmadi.",
    '  pause',
    '  exit /b 1',
    ')',
    'echo [3/3] Windows .EXE fayllarini yaratish...',
    'call npm run desktop:pack',
    'if errorlevel 1 (',
    "  echo [XATO] .EXE yig'ishda xatolik yuz berdi.",
    '  pause',
    '  exit /b 1',
    ')',
    'echo.',
    'echo [TAYYOR] release\\ papkasida Shogirt-ERP .exe fayli yaratildi!',
    'start "" explorer "%~dp0release"',
    'pause',
    '',
  ].join('\r\n');
}

export function buildWindowsStartLocalBat(): string {
  return [
    '@echo off',
    'title Shogirt ERP Local Desktop (127.0.0.1)',
    'cd /d "%~dp0"',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    "  echo [XATO] Node.js topilmadi! https://nodejs.org saytidan LTS o'rnating.",
    '  pause',
    '  exit /b 1',
    ')',
    'if not exist "node_modules\\express" (',
    "  echo Kerakli server kutubxonalari o'rnatilmoqda...",
    '  call npm install --omit=dev --no-audit --no-fund',
    ')',
    'set "NODE_ENV=production"',
    'set "PORT=3000"',
    'set "SHOGIRT_LOCAL_ONLY=true"',
    'set "SHOGIRT_DESKTOP=true"',
    'set "SHOGIRT_USER_DATA=%APPDATA%\\Shogirt ERP"',
    'start "" /b cmd /c "node dist\\server.cjs"',
    'timeout /t 2 /nobreak >nul',
    'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (',
    '  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="http://localhost:3000/" --window-size=1440,900',
    '  exit /b 0',
    ')',
    'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (',
    '  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="http://localhost:3000/" --window-size=1440,900',
    '  exit /b 0',
    ')',
    'start "" "http://localhost:3000/"',
    '',
  ].join('\r\n');
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}
