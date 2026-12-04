import React, { useState, useEffect, useRef, useCallback } from 'react';
import { RefreshCw, CheckSquare, AlertTriangle, CheckCircle2, X, ArrowRight, ExternalLink } from 'lucide-react';
import { Order } from '../types';
import { Language } from '../locales';
import {
  WORKSPACE_AUTHORIZED_DOMAINS_URL,
  WORKSPACE_OAUTH_CONSENT_URL,
  WorkspaceAuthErrorInfo,
  formatWorkspaceAuthError,
  getPreferredWorkspaceEmail,
  initWorkspaceAuth,
  googleWorkspaceSignIn,
  getWorkspaceAccessToken,
} from '../lib/workspaceAuth';
import { WorkspaceApiError } from '../lib/workspaceApis';
import {
  OrderTaskSyncConfig,
  PendingOrderTaskChange,
  SyncedOrderTaskMapping,
  TEX_TASKS_SYNC_UPDATED_EVENT,
  buildOrderStageSignature,
  detectOrderTaskSyncChanges,
  executeOrderTaskSyncBatch,
  loadOrderTaskMappings,
  loadOrderTaskSyncConfig,
  loadPendingSyncQueue,
  mergePendingSyncQueue,
  saveOrderTaskMappings,
  saveOrderTaskSyncConfig,
  savePendingSyncQueue,
} from '../lib/orderTaskSync';

interface OrderTaskSyncOverlayProps {
  orders: Order[];
  lang: Language;
  onSyncCompleted?: (message: string) => void;
}

export default function OrderTaskSyncOverlay({
  orders,
  lang,
  onSyncCompleted,
}: OrderTaskSyncOverlayProps) {
  const isUz = lang === 'uz';

  const [config, setConfig] = useState<OrderTaskSyncConfig>(() => loadOrderTaskSyncConfig());
  const [mappings, setMappings] = useState<Record<string, SyncedOrderTaskMapping>>(() =>
    loadOrderTaskMappings()
  );
  const [pendingQueue, setPendingQueue] = useState<PendingOrderTaskChange[]>(() =>
    loadPendingSyncQueue()
  );
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<WorkspaceAuthErrorInfo | null>(null);

  // Track previous order statuses/signatures so background transitions into 'tikuv' or 'qadoqlash' are detected live
  const prevOrderStatesRef = useRef<
    Record<string, { status: Order['status']; signature: string }> | null
  >(null);

  useEffect(() => {
    const syncStateFromStorage = () => {
      setConfig(loadOrderTaskSyncConfig());
      setMappings(loadOrderTaskMappings());
      setPendingQueue(loadPendingSyncQueue());
    };
    window.addEventListener(TEX_TASKS_SYNC_UPDATED_EVENT, syncStateFromStorage);
    window.addEventListener('storage', syncStateFromStorage);
    return () => {
      window.removeEventListener(TEX_TASKS_SYNC_UPDATED_EVENT, syncStateFromStorage);
      window.removeEventListener('storage', syncStateFromStorage);
    };
  }, []);

  useEffect(() => {
    const unsub = initWorkspaceAuth(
      (_user, token) => setAccessToken(token),
      () => setAccessToken(null)
    );
    void getWorkspaceAccessToken().then((tok) => {
      if (tok) setAccessToken(tok);
    });
    return () => unsub();
  }, []);

  // Background watcher: detect order status transitions to 'tikuv' / 'qadoqlash' (or synced 'yakunlandi')
  useEffect(() => {
    const nextSnapshot: Record<string, { status: Order['status']; signature: string }> = {};
    for (const o of orders) {
      nextSnapshot[o.id] = {
        status: o.status,
        signature: buildOrderStageSignature(o),
      };
    }

    if (prevOrderStatesRef.current === null) {
      prevOrderStatesRef.current = nextSnapshot;
      return;
    }

    const prevSnapshot = prevOrderStatesRef.current;
    prevOrderStatesRef.current = nextSnapshot;

    const currentConfig = loadOrderTaskSyncConfig();
    if (!currentConfig.enabled || !currentConfig.taskListId) {
      return;
    }

    const currentMappings = loadOrderTaskMappings();
    const detected = detectOrderTaskSyncChanges(
      prevSnapshot,
      orders,
      currentMappings,
      currentConfig.taskListId
    );

    if (detected.length > 0) {
      const existingQueue = loadPendingSyncQueue();
      const merged = mergePendingSyncQueue(existingQueue, detected);
      savePendingSyncQueue(merged);
      setPendingQueue(merged);
      setSyncError(null);
      setIsDialogOpen(true);
    }
  }, [orders]);

  const handleConfirmAndSync = useCallback(async () => {
    const currentConfig = loadOrderTaskSyncConfig();
    if (!currentConfig.taskListId || pendingQueue.length === 0) {
      setIsDialogOpen(false);
      return;
    }

    const token = accessToken || (await getWorkspaceAccessToken());
    if (!token) {
      setSyncError(
        isUz
          ? 'Google Tasks hisobingizga ulanish talab etiladi.'
          : 'Требуется вход в аккаунт Google Tasks.'
      );
      return;
    }

    setIsSyncing(true);
    setSyncError(null);
    try {
      const currentMappings = loadOrderTaskMappings();
      const { updatedMappings, syncedCount } = await executeOrderTaskSyncBatch(
        token,
        currentConfig.taskListId,
        pendingQueue,
        currentMappings
      );

      saveOrderTaskMappings(updatedMappings);
      savePendingSyncQueue([]);
      saveOrderTaskSyncConfig({
        ...currentConfig,
        lastSyncedAt: new Date().toISOString(),
      });

      setMappings(updatedMappings);
      setPendingQueue([]);
      setIsDialogOpen(false);

      onSyncCompleted?.(
        isUz
          ? `${syncedCount} ta buyurtma vazifasi Google Tasks bilan sinxronizatsiya qilindi.`
          : `Синхронизировано задач с Google Tasks: ${syncedCount}.`
      );
    } catch (err: any) {
      if (err instanceof WorkspaceApiError && err.isUnauthorized) {
        setAccessToken(null);
      }
      setSyncError(err?.message || 'Google Tasks sync error');
    } finally {
      setIsSyncing(false);
    }
  }, [accessToken, isUz, onSyncCompleted, pendingQueue]);

  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setSyncError(null);
    setAuthError(null);
    const emailHint = getPreferredWorkspaceEmail();
    try {
      const res = await googleWorkspaceSignIn(emailHint, { scopeMode: 'core' });
      setAccessToken(res.accessToken);
    } catch (err: any) {
      const formatted = formatWorkspaceAuthError(err, emailHint, isUz ? 'uz' : 'ru');
      setAuthError(formatted);
      setSyncError(formatted.message);
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleDiscardQueue = () => {
    savePendingSyncQueue([]);
    setPendingQueue([]);
    setIsDialogOpen(false);
  };

  if (!isDialogOpen || pendingQueue.length === 0) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-slate-900 border border-cyan-500/35 rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 shrink-0">
              <CheckSquare className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-white">
                {isUz
                  ? 'Google Tasks bilan sinxronizatsiyani tasdiqlang'
                  : 'Подтвердите синхронизацию с Google Tasks'}
              </h3>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                {isUz
                  ? `Buyurtma bosqichi ("Tikuv" / "Qadoqlash") o‘zgargani aniqlandi. "${
                      config.taskListTitle || 'Google Tasks'
                    }" ro‘yxatida quyidagi ${pendingQueue.length} ta vazifa yaratiladi yoki yangilanadi:`
                  : `Обнаружен переход заказа на этап «Tikuv» или «Qadoqlash». В списке «${
                      config.taskListTitle || 'Google Tasks'
                    }» будут созданы или обновлены следующие задачи (${pendingQueue.length}):`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsDialogOpen(false)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-slate-950/85 border border-white/10 rounded-xl p-3 max-h-56 overflow-y-auto space-y-2">
          {pendingQueue.map((item) => (
            <div
              key={item.id}
              className="rounded-lg bg-slate-900/90 border border-white/10 p-2.5 text-xs flex items-start justify-between gap-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                      item.action === 'create'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {item.action === 'create'
                      ? isUz
                        ? 'YANGI'
                        : 'СОЗДАТЬ'
                      : isUz
                        ? 'YANGILASH'
                        : 'ОБНОВИТЬ'}
                  </span>
                  <span className="font-bold text-white truncate">{item.payload.title}</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 line-clamp-2 whitespace-pre-wrap">
                  {item.payload.notes}
                </p>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-1" />
            </div>
          ))}
        </div>

        {syncError && (
          <div className="bg-rose-950/70 border border-rose-500/40 text-rose-200 rounded-xl px-3 py-2.5 text-xs space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{syncError}</span>
            </div>
            {authError && (
              <div className="flex flex-wrap items-center gap-3 pl-6 text-[11px]">
                {authError.isUnauthorizedDomain && (
                  <a
                    href={WORKSPACE_AUTHORIZED_DOMAINS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-300 underline font-bold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Firebase → Authorized Domains</span>
                  </a>
                )}
                {authError.needsTestUserHint && (
                  <a
                    href={WORKSPACE_OAUTH_CONSENT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-300 underline font-bold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Cloud Console → Test Users</span>
                  </a>
                )}
                {authError.isIpLoopback && typeof window !== 'undefined' && (
                  <a
                    href={window.location.href.replace('127.0.0.1', 'localhost')}
                    className="inline-flex items-center gap-1 text-amber-300 underline font-bold"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{isUz ? 'localhost da ochish' : 'Открыть на localhost'}</span>
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={isSyncing}
            onClick={handleDiscardQueue}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {isUz ? 'Bekor qilish' : 'Отмена'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => setIsDialogOpen(false)}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {isUz ? 'Keyinroq' : 'Отложить'}
            </button>

            {accessToken ? (
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void handleConfirmAndSync()}
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSyncing ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isUz ? 'Tasdiqlash va Sinxronlash' : 'Подтвердить и синхронизировать'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleGoogleSignIn()}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-[#1f1f1f] text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isSigningIn ? (isUz ? 'Kirilmoqda...' : 'Вход...') : 'Sign in with Google'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
