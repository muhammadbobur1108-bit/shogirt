import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHAT_WORKSPACE_SCOPES,
  CORE_WORKSPACE_SCOPES,
  WORKSPACE_SCOPES,
  formatWorkspaceAuthError,
} from './workspaceAuth';

describe('workspaceAuth', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps CORE_WORKSPACE_SCOPES free of Google Chat scopes while WORKSPACE_SCOPES includes both', () => {
    expect(CORE_WORKSPACE_SCOPES.some((s) => s.includes('chat.'))).toBe(false);
    expect(CORE_WORKSPACE_SCOPES).toContain('https://www.googleapis.com/auth/spreadsheets');
    expect(CORE_WORKSPACE_SCOPES).toContain('https://www.googleapis.com/auth/drive');
    expect(CORE_WORKSPACE_SCOPES).toContain('https://www.googleapis.com/auth/tasks');
    expect(WORKSPACE_SCOPES.length).toBe(
      CORE_WORKSPACE_SCOPES.length + CHAT_WORKSPACE_SCOPES.length
    );
  });

  it('reports unauthorized-domain with the actual host on Vercel instead of a 127.0.0.1 error', () => {
    vi.stubGlobal('window', {
      location: {
        hostname: 'shogirt-api.vercel.app',
        href: 'https://shogirt-api.vercel.app/',
      },
    });

    const info = formatWorkspaceAuthError(
      { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
      'officeteambe@gmail.com',
      'uz'
    );

    expect(info.isUnauthorizedDomain).toBe(true);
    expect(info.unauthorizedHost).toBe('shogirt-api.vercel.app');
    expect(info.isIpLoopback).toBe(false);
    expect(info.message).toContain('shogirt-api.vercel.app');
    expect(info.message).not.toContain('127.0.0.1');
  });

  it('only flags isIpLoopback when hostname is 127.0.0.1', () => {
    vi.stubGlobal('window', {
      location: {
        hostname: '127.0.0.1',
        href: 'http://127.0.0.1:3000/',
      },
    });

    const info = formatWorkspaceAuthError(
      { code: 'auth/unauthorized-domain' },
      'officeteambe@gmail.com',
      'ru'
    );

    expect(info.isIpLoopback).toBe(true);
    expect(info.isUnauthorizedDomain).toBe(false);
    expect(info.message).toContain('http://localhost:3000/');
  });

  it('suggests core scopes and Test Users on access_denied or popup-closed errors', () => {
    vi.stubGlobal('window', {
      location: {
        hostname: 'shogirt-api.vercel.app',
        href: 'https://shogirt-api.vercel.app/',
      },
    });

    const denied = formatWorkspaceAuthError(
      { message: 'Error 403: access_denied' },
      'officeteambe@gmail.com',
      'uz'
    );
    expect(denied.needsTestUserHint).toBe(true);
    expect(denied.suggestCoreScopes).toBe(true);
    expect(denied.isUnauthorizedDomain).toBe(false);

    const closed = formatWorkspaceAuthError(
      { code: 'auth/popup-closed-by-user' },
      'officeteambe@gmail.com',
      'ru'
    );
    expect(closed.isPopupClosed).toBe(true);
    expect(closed.needsTestUserHint).toBe(true);
    expect(closed.suggestCoreScopes).toBe(true);
  });
});
