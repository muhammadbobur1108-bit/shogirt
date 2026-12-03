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

export const WORKSPACE_SCOPES = [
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

function createGoogleProvider(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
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
  loginHint?: string
): Promise<{
  user: User;
  accessToken: string;
}> => {
  try {
    isSigningIn = true;
    const hint = (loginHint ?? getPreferredWorkspaceEmail()).trim();
    if (hint) {
      setPreferredWorkspaceEmail(hint);
    }
    const provider = createGoogleProvider(hint);
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain OAuth access token from Google sign-in.');
    }
    cachedAccessToken = credential.accessToken;
    if (result.user.email) {
      setPreferredWorkspaceEmail(result.user.email);
    }
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export function formatWorkspaceAuthError(
  err: any,
  targetEmail: string,
  lang: 'uz' | 'ru' = 'uz'
): { message: string; needsTestUserHint: boolean; isPopupClosed: boolean } {
  const raw = String(err?.code || err?.message || '').toLowerCase();
  const isUz = lang === 'uz';

  const isIpLoopback =
    typeof window !== 'undefined' && window.location.hostname === '127.0.0.1';

  if (raw.includes('unauthorized-domain') || isIpLoopback) {
    const localhostUrl =
      typeof window !== 'undefined'
        ? window.location.href.replace('127.0.0.1', 'localhost')
        : 'http://localhost:3000/';
    return {
      message: isUz
        ? `Google bilan kirish 127.0.0.1 manzilida ishlamaydi. Iltimos, ${localhostUrl} manzili orqali oching yoki Sozlamalardan yangi .EXE to'plamini yuklab yangilang.`
        : `Вход через Google не работает по адресу 127.0.0.1. Откройте приложение по адресу ${localhostUrl} или обновите .EXE пакет в Настройках.`,
      needsTestUserHint: false,
      isPopupClosed: true,
    };
  }

  if (raw.includes('popup-closed-by-user') || raw.includes('cancelled-popup-request')) {
    return {
      message: isUz
        ? `Google kirish oynasi yopildi (${targetEmail}). Agar oynada "403: access_denied" chiqqan bo‘lsa — Google Cloud Console → Test users ga "${targetEmail}" ni qo‘shing. Agar oyna darrov yopilayotgan bo‘lsa — ilovani alohida brauzer oynasida ochib kirib ko‘ring.`
        : `Окно входа Google было закрыто (${targetEmail}). Если в окне была ошибка «403: access_denied», добавьте «${targetEmail}» в Test users в Google Cloud Console. Если окно закрывается сразу внутри превью — откройте приложение в отдельной вкладке браузера.`,
      needsTestUserHint: true,
      isPopupClosed: true,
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
        ? `"${targetEmail}" hisobi ruxsat ololmadi (Permission denied / Test Users). Google Cloud Console → Audience → Test users bo‘limiga "${targetEmail}" ni qo‘shing va barcha ruxsat katakchalarini belgilab qayta kiring.`
        : `Аккаунт «${targetEmail}» не получил доступ (Permission denied / Test Users). Добавьте «${targetEmail}» в Google Cloud Console → Audience → Test users и отметьте все разрешения при входе.`,
      needsTestUserHint: true,
      isPopupClosed: false,
    };
  }

  if (raw.includes('popup-blocked')) {
    return {
      message: isUz
        ? 'Brauzer pop-up oynani blokladi. Brauzer manzil satridan pop-up oynalarga ruxsat bering yoki ilovani alohida oynada oching.'
        : 'Браузер заблокировал всплывающее окно авторизации Google. Разрешите pop-up окна или откройте приложение в отдельной вкладке.',
      needsTestUserHint: false,
      isPopupClosed: true,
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
  await auth.signOut();
};
