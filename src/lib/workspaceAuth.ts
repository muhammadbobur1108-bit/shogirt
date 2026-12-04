import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_PROJECT_ID = firebaseConfig.projectId;
export const PRIMARY_WORKSPACE_EMAIL = 'officeteambe@gmail.com';
export const WORKSPACE_OAUTH_CONSENT_URL = `https://console.cloud.google.com/auth/audience?project=${WORKSPACE_PROJECT_ID}`;
export const WORKSPACE_AUTHORIZED_DOMAINS_URL = `https://console.firebase.google.com/project/${WORKSPACE_PROJECT_ID}/authentication/settings`;

export const CORE_WORKSPACE_SCOPES = [
  // Google Tasks
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/tasks.readonly',
  // Google Docs, Sheets & Drive
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
] as const;

export const CHAT_WORKSPACE_SCOPES = [
  // Google Chat (user-level scopes; domain-wide chat.admin.* scopes omitted to avoid 403 Permission denied for standard accounts)
  'https://www.googleapis.com/auth/chat.customemojis',
  'https://www.googleapis.com/auth/chat.customemojis.readonly',
  'https://www.googleapis.com/auth/chat.delete',
  'https://www.googleapis.com/auth/chat.memberships',
  'https://www.googleapis.com/auth/chat.memberships.readonly',
  'https://www.googleapis.com/auth/chat.messages',
  'https://www.googleapis.com/auth/chat.messages.create',
  'https://www.googleapis.com/auth/chat.messages.reactions',
  'https://www.googleapis.com/auth/chat.messages.reactions.create',
  'https://www.googleapis.com/auth/chat.messages.reactions.readonly',
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/chat.spaces',
  'https://www.googleapis.com/auth/chat.spaces.create',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.users.readstate',
  'https://www.googleapis.com/auth/chat.users.readstate.readonly',
  'https://www.googleapis.com/auth/chat.users.sections',
  'https://www.googleapis.com/auth/chat.users.sections.readonly',
  'https://www.googleapis.com/auth/chat.users.spacesettings',
] as const;

export const WORKSPACE_SCOPES = [
  ...CHAT_WORKSPACE_SCOPES,
  ...CORE_WORKSPACE_SCOPES,
] as const;

export type WorkspaceScopeMode = 'all' | 'core';

export interface WorkspaceAuthErrorInfo {
  message: string;
  needsTestUserHint: boolean;
  isPopupClosed: boolean;
  isUnauthorizedDomain: boolean;
  unauthorizedHost: string | null;
  isIpLoopback: boolean;
  suggestCoreScopes: boolean;
}

const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

// Non-secret UI preference for which Google account email to pre-hint during login.
const PREFERRED_EMAIL_KEY = 'tex_erp_workspace_preferred_email';

export function getPreferredWorkspaceEmail(): string {
  try {
    const saved = localStorage.getItem(PREFERRED_EMAIL_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore storage failures
  }
  return PRIMARY_WORKSPACE_EMAIL;
}

export function setPreferredWorkspaceEmail(email: string): void {
  const clean = email.trim();
  if (!clean) return;
  try {
    localStorage.setItem(PREFERRED_EMAIL_KEY, clean);
  } catch {
    // ignore storage failures
  }
}

function createGoogleProvider(
  loginHint?: string,
  scopeMode: WorkspaceScopeMode = 'all'
): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  const targetScopes =
    scopeMode === 'core' ? CORE_WORKSPACE_SCOPES : WORKSPACE_SCOPES;
  for (const scope of targetScopes) {
    provider.addScope(scope);
  }
  const effectiveHint = (loginHint ?? getPreferredWorkspaceEmail()).trim();
  provider.setCustomParameters({
    prompt: 'consent select_account',
    ...(effectiveHint ? { login_hint: effectiveHint } : {}),
  });
  return provider;
}

// In-memory cache ONLY for the Google Workspace OAuth access token.
// Never stored in localStorage or sessionStorage.
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let lastGrantedScopeMode: WorkspaceScopeMode = 'all';

export function getLastWorkspaceScopeMode(): WorkspaceScopeMode {
  return lastGrantedScopeMode;
}

export const initWorkspaceAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
};

export const googleWorkspaceSignIn = async (
  loginHint?: string,
  options?: { scopeMode?: WorkspaceScopeMode }
): Promise<{
  user: User;
  accessToken: string;
  scopeMode: WorkspaceScopeMode;
}> => {
  const scopeMode: WorkspaceScopeMode = options?.scopeMode || 'all';
  try {
    isSigningIn = true;
    const hint = (loginHint ?? getPreferredWorkspaceEmail()).trim();
    if (hint) {
      setPreferredWorkspaceEmail(hint);
    }
    const provider = createGoogleProvider(hint, scopeMode);
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain OAuth access token from Google sign-in.');
    }
    cachedAccessToken = credential.accessToken;
    lastGrantedScopeMode = scopeMode;
    if (result.user.email) {
      setPreferredWorkspaceEmail(result.user.email);
    }
    return {
      user: result.user,
      accessToken: cachedAccessToken,
      scopeMode,
    };
  } finally {
    isSigningIn = false;
  }
};

export function formatWorkspaceAuthError(
  err: any,
  targetEmail: string,
  lang: 'uz' | 'ru' = 'uz'
): WorkspaceAuthErrorInfo {
  const raw = String(err?.code || err?.message || '').toLowerCase();
  const isUz = lang === 'uz';
  const currentHost =
    typeof window !== 'undefined' ? window.location.hostname : '';
  const isIpLoopback = currentHost === '127.0.0.1';

  if (isIpLoopback) {
    const localhostUrl =
      typeof window !== 'undefined'
        ? window.location.href.replace('127.0.0.1', 'localhost')
        : 'http://localhost:3000/';
    return {
      message: isUz
        ? `Google bilan kirish 127.0.0.1 manzilida ishlamaydi. Iltimos, ${localhostUrl} manzili orqali oching.`
        : `Вход через Google не работает по адресу 127.0.0.1. Откройте приложение по адресу ${localhostUrl}.`,
      needsTestUserHint: false,
      isPopupClosed: true,
      isUnauthorizedDomain: false,
      unauthorizedHost: null,
      isIpLoopback: true,
      suggestCoreScopes: false,
    };
  }

  if (raw.includes('unauthorized-domain')) {
    const hostLabel = currentHost || 'shogirt-api.vercel.app';
    return {
      message: isUz
        ? `"${hostLabel}" domeni Firebase Authentication → Authorized domains ro‘yxatiga qo‘shilmagan. Quyidagi tugma orqali Firebase Console ga o‘tib "${hostLabel}" domenini qo‘shing va qayta kiring.`
        : `Домен «${hostLabel}» не добавлен в Firebase Authentication → Authorized domains. Перейдите в Firebase Console по кнопке ниже, добавьте домен «${hostLabel}» и повторите вход.`,
      needsTestUserHint: true,
      isPopupClosed: false,
      isUnauthorizedDomain: true,
      unauthorizedHost: hostLabel,
      isIpLoopback: false,
      suggestCoreScopes: false,
    };
  }

  if (raw.includes('popup-closed-by-user') || raw.includes('cancelled-popup-request')) {
    return {
      message: isUz
        ? `Google kirish oynasi yopildi (${targetEmail}). Agar oynada "403: access_denied" chiqqan bo‘lsa — Google Cloud Console → Test users ga "${targetEmail}" ni qo‘shing. Shaxsiy @gmail.com da faqat Sheets/Drive/Docs/Tasks bilan kirish uchun pastdagi zaxira tugmasini bosib ko‘ring.`
        : `Окно входа Google было закрыто (${targetEmail}). Если в окне была ошибка «403: access_denied», добавьте «${targetEmail}» в Test users в Google Cloud Console. Для личного @gmail.com также попробуйте вход только для Sheets/Drive/Docs/Tasks ниже.`,
      needsTestUserHint: true,
      isPopupClosed: true,
      isUnauthorizedDomain: false,
      unauthorizedHost: null,
      isIpLoopback: false,
      suggestCoreScopes: true,
    };
  }

  if (
    raw.includes('access_denied') ||
    raw.includes('access-denied') ||
    raw.includes('permission') ||
    raw.includes('insufficient') ||
    raw.includes('unverified') ||
    raw.includes('test')
  ) {
    return {
      message: isUz
        ? `"${targetEmail}" hisobi ruxsat ololmadi (Permission denied / Test Users). Google Cloud Console → Audience → Test users bo‘limiga "${targetEmail}" ni qo‘shing yoki pastdan Sheets/Drive/Docs/Tasks rejimi bilan kiring.`
        : `Аккаунт «${targetEmail}» не получил доступ (Permission denied / Test Users). Добавьте «${targetEmail}» в Google Cloud Console → Audience → Test users или войдите в режиме Sheets/Drive/Docs/Tasks ниже.`,
      needsTestUserHint: true,
      isPopupClosed: false,
      isUnauthorizedDomain: false,
      unauthorizedHost: null,
      isIpLoopback: false,
      suggestCoreScopes: true,
    };
  }

  if (raw.includes('popup-blocked')) {
    return {
      message: isUz
        ? 'Brauzer pop-up oynani blokladi. Brauzer manzil satridan pop-up oynalarga ruxsat bering yoki ilovani alohida oynada oching.'
        : 'Браузер заблокировал всплыющее окно авторизации Google. Разрешите pop-up окна или откройте приложение в отдельной вкладке.',
      needsTestUserHint: false,
      isPopupClosed: true,
      isUnauthorizedDomain: false,
      unauthorizedHost: null,
      isIpLoopback: false,
      suggestCoreScopes: false,
    };
  }

  return {
    message:
      err?.message ||
      (isUz
        ? 'Google hisobiga kirishda xatolik yuz berdi.'
        : 'Ошибка авторизации через Google.'),
    needsTestUserHint: raw.includes('403') || raw.includes('denied'),
    isPopupClosed: false,
    isUnauthorizedDomain: false,
    unauthorizedHost: null,
    isIpLoopback: false,
    suggestCoreScopes: true,
  };
}

export const getWorkspaceAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const invalidateWorkspaceAccessToken = () => {
  cachedAccessToken = null;
};

export const workspaceSignOut = async () => {
  cachedAccessToken = null;
  lastGrantedScopeMode = 'all';
  await auth.signOut();
};
