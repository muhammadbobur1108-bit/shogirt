import { describe, expect, it } from 'vitest';
import {
  buildWindowsBuildExeBat,
  buildWindowsLauncherBat,
  buildWindowsStartLocalBat,
  compareSemver,
  sanitizeDesktopAppUrl,
} from './desktopHelper';

describe('desktopHelper', () => {
  it('sanitizes valid http/https URLs and rejects javascript/file schemes', () => {
    expect(sanitizeDesktopAppUrl('https://erp.example.com/settings?tab=1', 'http://localhost:3000')).toBe(
      'https://erp.example.com'
    );
    expect(sanitizeDesktopAppUrl('javascript:alert(1)', 'http://localhost:3000')).toBe(
      'http://localhost:3000'
    );
    expect(sanitizeDesktopAppUrl('file:///C:/Windows/System32', 'http://localhost:3000')).toBe(
      'http://localhost:3000'
    );
  });

  it('generates Windows standalone Edge/Chrome --app launcher batch script', () => {
    const bat = buildWindowsLauncherBat('https://ais-pre-app.run.app/test');
    expect(bat).toContain('set "APP_URL=https://ais-pre-app.run.app/"');
    expect(bat).toContain('msedge.exe" --app="%APP_URL%"');
    expect(bat).toContain('chrome.exe" --app="%APP_URL%"');
  });

  it('generates Build-Windows-EXE batch script invoking desktop:pack', () => {
    const bat = buildWindowsBuildExeBat();
    expect(bat).toContain('electron-builder');
    expect(bat).toContain('npm run desktop:pack');
  });

  it('generates Start-Local-Server batch script restricted to local 127.0.0.1', () => {
    const bat = buildWindowsStartLocalBat();
    expect(bat).toContain('SHOGIRT_LOCAL_ONLY=true');
    expect(bat).toContain('http://localhost:3000/');
  });

  it('compares semantic versions accurately', () => {
    expect(compareSemver('1.3.0', '1.2.0')).toBe(1);
    expect(compareSemver('v1.2.0', '1.2.0')).toBe(0);
    expect(compareSemver('1.1.9', '1.2.0')).toBe(-1);
  });
});
