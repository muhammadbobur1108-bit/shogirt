import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { User } from 'firebase/auth';
import {
  MessageSquare,
  CheckSquare,
  FileText,
  RefreshCw,
  Send,
  Plus,
  Trash2,
  Check,
  Edit3,
  ExternalLink,
  Search,
  AlertTriangle,
  LogOut,
  ShieldAlert,
  Calendar,
  FolderPlus,
  FilePlus,
  Save,
  X,
  CheckCircle2,
  Clock,
  ClipboardList,
  Layers,
  FileSpreadsheet,
  ArrowDownToLine,
} from 'lucide-react';
import { Language } from '../locales';
import GoogleSheetsErpSyncPanel from './GoogleSheetsErpSyncPanel';
import {
  LinkedGoogleSheetSource,
  PRODUCTION_STAGE_KEYS,
  SHEETS_AUTO_SYNC_INTERVAL_MS,
  SheetsAutoSyncConfig,
  TEX_LINKED_SHEET_UPDATED_EVENT,
  loadLinkedSheetSource,
  loadSheetsAutoSyncConfig,
  loadStageSheetBindings,
  pullAndSyncFromGoogleSheets,
  saveSheetsAutoSyncConfig,
  syncAllConfiguredStageSheets,
} from '../services/googleSheetsService';
import { Order } from '../types';
import { FactoryLedgerRow, OrderSizeMatrix } from '../lib/ordersSizeStore';
import {
  DriveDocSummary,
  GoogleDocDetail,
  listGoogleDocs,
  getGoogleDoc,
  extractDocPlainText,
  createGoogleDoc,
  appendTextToGoogleDoc,
  replaceGoogleDocContent,
  trashGoogleDoc,
  getReportOrderChoices,
  previewOrderProductionReport,
  buildFormalReportConfirmationPreview,
  generateProductionReportFromOrder,
  getGoogleDocWebUrl,
} from '../services/googleDocsService';
import {
  PRIMARY_WORKSPACE_EMAIL,
  WORKSPACE_AUTHORIZED_DOMAINS_URL,
  WORKSPACE_OAUTH_CONSENT_URL,
  WorkspaceAuthErrorInfo,
  WorkspaceScopeMode,
  formatWorkspaceAuthError,
  getLastWorkspaceScopeMode,
  getPreferredWorkspaceEmail,
  initWorkspaceAuth,
  googleWorkspaceSignIn,
  getWorkspaceAccessToken,
  setPreferredWorkspaceEmail,
  workspaceSignOut,
} from '../lib/workspaceAuth';
import {
  WorkspaceApiError,
  CHAT_CONSOLE_CONFIG_URL,
  ChatSpace,
  ChatMessage,
  GoogleTaskList,
  GoogleTaskItem,
  listChatSpaces,
  createChatSpace,
  listChatMessages,
  sendChatMessage,
  deleteChatMessage,
  listErpChatSpaces,
  createErpChatSpace,
  listErpChatMessages,
  sendErpChatMessage,
  deleteErpChatMessage,
  listTaskLists,
  createTaskList,
  listTasks,
  createTask,
  updateTask,
  deleteTask,
} from '../lib/workspaceApis';
import {
  OrderTaskSyncConfig,
  SyncedOrderTaskMapping,
  TEX_TASKS_SYNC_UPDATED_EVENT,
  detectOrderTaskSyncChanges,
  executeOrderTaskSyncBatch,
  loadOrderTaskMappings,
  loadOrderTaskSyncConfig,
  loadPendingSyncQueue,
  saveOrderTaskMappings,
  saveOrderTaskSyncConfig,
  savePendingSyncQueue,
} from '../lib/orderTaskSync';

export type WorkspaceServiceTab = 'tasks' | 'sheets' | 'docs' | 'chat';

interface WorkspaceHubViewProps {
  lang: Language;
  orders: Order[];
  ledgerRows?: FactoryLedgerRow[];
  sizeMatrices?: Record<string, OrderSizeMatrix>;
  preselectedOrderNo?: string | null;
  initialService?: WorkspaceServiceTab;
  onClearPreselectedOrder?: () => void;
  onNavigateToOrders?: () => void;
  onSheetsPullCompleted?: (message: string) => void;
}

interface PendingConfirmation {
  title: string;
  description: string;
  previewText?: string;
  confirmLabel: string;
  variant: 'primary' | 'danger';
  requiresGoogleToken?: boolean;
  execute: (token: string) => Promise<void>;
}

const GoogleSignInMaterialButton: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}> = ({ onClick, disabled, label = 'Sign in with Google' }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="gsi-material-button inline-flex items-center justify-center bg-white hover:bg-slate-50 active:bg-slate-100 text-[#1f1f1f] border border-[#747775] rounded-[4px] h-10 px-3 font-medium text-sm tracking-[0.25px] shadow-xs transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed select-none"
  >
    <div className="gsi-material-button-content-wrapper flex items-center gap-2.5">
      <div className="gsi-material-button-icon w-[18px] h-[18px] shrink-0">
        <svg
          version="1.1"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 48 48"
          style={{ display: 'block', width: '18px', height: '18px' }}
        >
          <path
            fill="#EA4335"
            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
          />
          <path
            fill="#4285F4"
            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
          />
          <path
            fill="#FBBC05"
            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
          />
          <path
            fill="#34A853"
            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
          />
          <path fill="none" d="M0 0h48v48H0z" />
        </svg>
      </div>
      <span className="gsi-material-button-contents font-sans font-medium">{label}</span>
    </div>
  </button>
);

export default function WorkspaceHubView({
  lang,
  orders,
  ledgerRows = [],
  sizeMatrices = {},
  preselectedOrderNo,
  initialService,
  onClearPreselectedOrder,
  onNavigateToOrders,
  onSheetsPullCompleted,
}: WorkspaceHubViewProps) {
  const isUz = lang === 'uz';

  // Auth State
  const [needsAuth, setNeedsAuth] = useState<boolean>(true);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [targetGoogleEmail, setTargetGoogleEmail] = useState<string>(() =>
    getPreferredWorkspaceEmail()
  );
  const [authError, setAuthError] = useState<WorkspaceAuthErrorInfo | null>(null);
  const [copiedDomain, setCopiedDomain] = useState<boolean>(false);
  const [chatTransport, setChatTransport] = useState<'google' | 'erp_local'>('google');

  // Active sub-tab
  const [activeService, setActiveService] = useState<WorkspaceServiceTab>(
    initialService || 'tasks'
  );

  // Confirmation modal state (MANDATORY for all mutating/destructive operations)
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [isExecutingAction, setIsExecutingAction] = useState<boolean>(false);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Google Chat state
  const [chatSpaces, setChatSpaces] = useState<ChatSpace[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<ChatSpace | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState<boolean>(false);
  const [chatMessagesLoading, setChatMessagesLoading] = useState<boolean>(false);
  const [chatError, setChatError] = useState<{
    message: string;
    isChatAppNotFound: boolean;
    isPermissionDenied: boolean;
  } | null>(null);
  const [newMessageText, setNewMessageText] = useState<string>('');
  const [newSpaceName, setNewSpaceName] = useState<string>('');
  const [showNewSpaceForm, setShowNewSpaceForm] = useState<boolean>(false);

  // Google Tasks state
  const [taskLists, setTaskLists] = useState<GoogleTaskList[]>([]);
  const [selectedTaskListId, setSelectedTaskListId] = useState<string>('');
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState<boolean>(false);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [taskFilter, setTaskFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [newTaskTitle, setNewTaskTitle] = useState<string>('');
  const [newTaskNotes, setNewTaskNotes] = useState<string>('');
  const [newTaskDue, setNewTaskDue] = useState<string>('');
  const [newTaskListTitle, setNewTaskListTitle] = useState<string>('');
  const [showNewTaskListForm, setShowNewTaskListForm] = useState<boolean>(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskTitle, setEditingTaskTitle] = useState<string>('');
  const [editingTaskNotes, setEditingTaskNotes] = useState<string>('');
  const [editingTaskDue, setEditingTaskDue] = useState<string>('');
  const [syncConfig, setSyncConfig] = useState<OrderTaskSyncConfig>(() =>
    loadOrderTaskSyncConfig()
  );
  const [syncMappings, setSyncMappings] = useState<Record<string, SyncedOrderTaskMapping>>(() =>
    loadOrderTaskMappings()
  );
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(
    () => loadPendingSyncQueue().length
  );

  // Linked Google Sheet / 30-min Background Auto-Sync state
  const [linkedSheetSource, setLinkedSheetSource] = useState<LinkedGoogleSheetSource | null>(() =>
    loadLinkedSheetSource()
  );
  const [sheetsAutoSync, setSheetsAutoSync] = useState<SheetsAutoSyncConfig>(() =>
    loadSheetsAutoSyncConfig()
  );
  const [nextSheetsSyncAt, setNextSheetsSyncAt] = useState<string | null>(null);
  const [isPullingFromSheets, setIsPullingFromSheets] = useState<boolean>(false);
  const isPullingRef = useRef<boolean>(false);

  // Google Docs state
  const [docsList, setDocsList] = useState<DriveDocSummary[]>([]);
  const [docsLoading, setDocsLoading] = useState<boolean>(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docsSearch, setDocsSearch] = useState<string>('');
  const [selectedDocMeta, setSelectedDocMeta] = useState<DriveDocSummary | null>(null);
  const [selectedDocDetail, setSelectedDocDetail] = useState<GoogleDocDetail | null>(null);
  const [docContentLoading, setDocContentLoading] = useState<boolean>(false);
  const [isEditingDoc, setIsEditingDoc] = useState<boolean>(false);
  const [docDraftText, setDocDraftText] = useState<string>('');
  const [docAppendText, setDocAppendText] = useState<string>('');
  const [showNewDocModal, setShowNewDocModal] = useState<boolean>(false);
  const [newDocTitle, setNewDocTitle] = useState<string>('');
  const [newDocBody, setNewDocBody] = useState<string>('');
  const [showOrderReportModal, setShowOrderReportModal] = useState<boolean>(false);
  const [selectedReportOrderKey, setSelectedReportOrderKey] = useState<string>('');
  const [customReportTitle, setCustomReportTitle] = useState<string>('');

  useEffect(() => {
    const unsubscribe = initWorkspaceAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
        setNeedsAuth(false);
      },
      () => {
        setAccessToken(null);
        setNeedsAuth(true);
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const refreshSync = () => {
      setSyncConfig(loadOrderTaskSyncConfig());
      setSyncMappings(loadOrderTaskMappings());
      setPendingSyncCount(loadPendingSyncQueue().length);
    };
    window.addEventListener(TEX_TASKS_SYNC_UPDATED_EVENT, refreshSync);
    return () => window.removeEventListener(TEX_TASKS_SYNC_UPDATED_EVENT, refreshSync);
  }, []);

  useEffect(() => {
    const refreshLinkedSheet = () => {
      setLinkedSheetSource(loadLinkedSheetSource());
    };
    window.addEventListener(TEX_LINKED_SHEET_UPDATED_EVENT, refreshLinkedSheet);
    return () => window.removeEventListener(TEX_LINKED_SHEET_UPDATED_EVENT, refreshLinkedSheet);
  }, []);

  const reportOrderChoices = useMemo(
    () => getReportOrderChoices(orders, ledgerRows),
    [orders, ledgerRows]
  );

  useEffect(() => {
    if (
      !selectedReportOrderKey &&
      reportOrderChoices.length > 0
    ) {
      setSelectedReportOrderKey(reportOrderChoices[0].orderKey);
    }
  }, [reportOrderChoices, selectedReportOrderKey]);

  useEffect(() => {
    if (initialService) {
      setActiveService(initialService);
    }
  }, [initialService]);

  useEffect(() => {
    if (!preselectedOrderNo) return;
    setActiveService('docs');
    const upper = preselectedOrderNo.trim().toUpperCase();
    const matched = reportOrderChoices.find(
      (c) =>
        c.orderKey.toUpperCase() === upper || c.orderNo.toUpperCase() === upper
    );
    setSelectedReportOrderKey(matched?.orderKey || preselectedOrderNo);
    setCustomReportTitle('');
    setShowOrderReportModal(true);
    onClearPreselectedOrder?.();
  }, [preselectedOrderNo, reportOrderChoices, onClearPreselectedOrder]);

  const activeOrderReportModel = useMemo(() => {
    const key = selectedReportOrderKey || reportOrderChoices[0]?.orderKey || '';
    if (!key) return null;
    return previewOrderProductionReport({
      orderNoOrId: key,
      orders,
      ledgerRows,
      sizeMatrices,
      lang,
      customTitle: customReportTitle,
    });
  }, [
    selectedReportOrderKey,
    reportOrderChoices,
    orders,
    ledgerRows,
    sizeMatrices,
    lang,
    customReportTitle,
  ]);

  const showNotice = useCallback((type: 'success' | 'error', text: string) => {
    setActionBanner({ type, text });
    setTimeout(() => {
      setActionBanner((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }, []);

  const requireToken = useCallback(async (): Promise<string | null> => {
    const token = accessToken || (await getWorkspaceAccessToken());
    if (!token) {
      setNeedsAuth(true);
      return null;
    }
    return token;
  }, [accessToken]);

  const handlePullDataFromSheets = useCallback(
    async (isBackgroundAuto = false) => {
      if (isPullingRef.current) return;
      const token = accessToken || (await getWorkspaceAccessToken());
      const currentLinked = loadLinkedSheetSource();
      const stageBindings = loadStageSheetBindings();
      const enabledStageBindings = PRODUCTION_STAGE_KEYS.filter((st) => {
        const b = stageBindings[st];
        return Boolean(b && b.enabled && (b.csvUrl || b.spreadsheetId));
      });
      const hasCsvStageBinding = enabledStageBindings.some(
        (st) => stageBindings[st]?.sourceType === 'csv' && Boolean(stageBindings[st]?.csvUrl)
      );

      if (
        !token &&
        !hasCsvStageBinding &&
        !(currentLinked?.sourceType === 'csv' && currentLinked.csvUrl)
      ) {
        if (!isBackgroundAuto) {
          setNeedsAuth(true);
          showNotice(
            'error',
            isUz
              ? 'Google Sheets dan ma’lumot tortish uchun avval Google hisobingiz bilan kiring.'
              : 'Для загрузки данных из Google Sheets сначала войдите через Google.'
          );
        }
        return;
      }

      isPullingRef.current = true;
      setIsPullingFromSheets(true);
      try {
        if (enabledStageBindings.length > 0) {
          const stagesToRun = token
            ? enabledStageBindings
            : enabledStageBindings.filter(
                (st) => stageBindings[st]?.sourceType === 'csv' && stageBindings[st]?.csvUrl
              );
          const report = await syncAllConfiguredStageSheets({
            accessToken: token,
            bindings: stageBindings,
            mode: 'upsert',
            lang,
            onlyStages: stagesToRun,
          });

          const nextSyncIso = new Date(
            Date.now() + (sheetsAutoSync.intervalMinutes || 30) * 60 * 1000
          ).toISOString();
          setNextSheetsSyncAt(nextSyncIso);

          const resultLabel = report.hasChanges
            ? `+${report.totalCreated} / ~${report.totalUpdated}`
            : isUz
              ? "O'zgarish yo'q"
              : 'Без изменений';

          setSheetsAutoSync((prev) => {
            const updatedCfg: SheetsAutoSyncConfig = {
              ...prev,
              lastSyncAt: report.syncedAt,
              ...(report.hasChanges ? { lastChangeAt: report.syncedAt } : {}),
              lastResultLabel: resultLabel,
            };
            saveSheetsAutoSyncConfig(updatedCfg);
            return updatedCfg;
          });

          if (report.hasChanges) {
            const msg = isUz
              ? `${report.results.length} ta bosqich Google Sheets fayllaridan yangi ma’lumot keldi: +${report.totalCreated} yangi, ${report.totalUpdated} yangilandi (jami ${report.totalRowsAfter} qator).`
              : `Обновлены заказы из ${report.results.length} этапных таблиц Google Sheets: +${report.totalCreated} новых, ${report.totalUpdated} обновлено (всего строк: ${report.totalRowsAfter}).`;
            showNotice('success', msg);
            onSheetsPullCompleted?.(msg);
          } else if (!isBackgroundAuto) {
            showNotice(
              'success',
              isUz
                ? `${report.results.length} ta bosqich Google Sheets fayli tekshirildi: barcha buyurtmalar dolzarb.`
                : `Проверено ${report.results.length} этапных таблиц: все заказы актуальны.`
            );
          }
          return;
        }

        const result = await pullAndSyncFromGoogleSheets({
          accessToken: token,
          source: currentLinked,
          existingRows: ledgerRows,
          mode: 'upsert',
          lang,
        });
        setLinkedSheetSource(result.source);

        const {
          createdCount,
          updatedCount,
          unchangedCount,
          skippedCount,
          totalRowsAfter,
          hasChanges,
        } = result.summary;

        const nextSyncIso = new Date(
          Date.now() +
            (sheetsAutoSync.intervalMinutes || 30) * 60 * 1000
        ).toISOString();
        setNextSheetsSyncAt(nextSyncIso);

        const resultLabel = hasChanges
          ? `+${createdCount} / ~${updatedCount}`
          : isUz
            ? "O'zgarish yo'q"
            : 'Без изменений';

        setSheetsAutoSync((prev) => {
          const updatedCfg: SheetsAutoSyncConfig = {
            ...prev,
            lastSyncAt: result.syncedAt,
            ...(hasChanges ? { lastChangeAt: result.syncedAt } : {}),
            lastResultLabel: resultLabel,
          };
          saveSheetsAutoSyncConfig(updatedCfg);
          return updatedCfg;
        });

        if (hasChanges) {
          const msg = isUz
            ? `Sheets dan yangi ma’lumot keldi («${result.sourceTitle}» → ${result.tabTitle}): +${createdCount} yangi, ${updatedCount} yangilandi${skippedCount > 0 ? `, ${skippedCount} o‘tkazildi` : ''} (jami ${totalRowsAfter} qator).`
            : `Новые данные из Sheets («${result.sourceTitle}» → ${result.tabTitle}): +${createdCount} новых, ${updatedCount} обновлено${skippedCount > 0 ? `, пропущено ${skippedCount}` : ''} (всего строк: ${totalRowsAfter}).`;

          showNotice('success', msg);
          onSheetsPullCompleted?.(msg);

          if (
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            try {
              new Notification(
                isUz
                  ? 'Tex ERP • Google Sheets yangilandi'
                  : 'Tex ERP • Google Sheets обновлён',
                { body: msg }
              );
            } catch {
              // ignore browser notification errors
            }
          }
        } else if (!isBackgroundAuto) {
          const noChangeMsg = isUz
            ? `«${result.sourceTitle}» tekshirildi: barcha ${unchangedCount} ta qator dolzarb (yangi o‘zgarish yo‘q).`
            : `Проверено «${result.sourceTitle}»: все ${unchangedCount} строк актуальны (новых изменений нет).`;
          showNotice('success', noChangeMsg);
        }
      } catch (err: any) {
        if (err?.isUnauthorized) {
          if (!isBackgroundAuto) setNeedsAuth(true);
        } else if (err?.code === 'NO_SPREADSHEET_FOUND' && !isBackgroundAuto) {
          setActiveService('sheets');
        }
        if (!isBackgroundAuto) {
          showNotice(
            'error',
            err?.message ||
              (isUz
                ? 'Google Sheets dan ma’lumotlarni tortib olishda xatolik.'
                : 'Ошибка загрузки данных из Google Sheets.')
          );
        } else {
          console.warn('Background 30-min Google Sheets sync failed:', err);
        }
      } finally {
        isPullingRef.current = false;
        setIsPullingFromSheets(false);
      }
    },
    [
      accessToken,
      isUz,
      lang,
      ledgerRows,
      onSheetsPullCompleted,
      sheetsAutoSync.intervalMinutes,
      showNotice,
    ]
  );

  const autoSyncHandlerRef = useRef(handlePullDataFromSheets);
  useEffect(() => {
    autoSyncHandlerRef.current = handlePullDataFromSheets;
  }, [handlePullDataFromSheets]);

  const stageBindingsSnapshot = loadStageSheetBindings();
  const hasCsvStageBindingConfigured = PRODUCTION_STAGE_KEYS.some(
    (st) =>
      stageBindingsSnapshot[st]?.enabled &&
      stageBindingsSnapshot[st]?.sourceType === 'csv' &&
      Boolean(stageBindingsSnapshot[st]?.csvUrl)
  );

  const canRunSheetsAutoSync =
    sheetsAutoSync.enabled &&
    ((Boolean(accessToken) && !needsAuth) ||
      hasCsvStageBindingConfigured ||
      Boolean(linkedSheetSource?.sourceType === 'csv' && linkedSheetSource.csvUrl));

  // Automatic background Google Sheets sync every 30 minutes
  useEffect(() => {
    if (!canRunSheetsAutoSync) {
      setNextSheetsSyncAt(null);
      return;
    }

    const intervalMs =
      (sheetsAutoSync.intervalMinutes || 30) * 60 * 1000 ||
      SHEETS_AUTO_SYNC_INTERVAL_MS;

    setNextSheetsSyncAt(new Date(Date.now() + intervalMs).toISOString());

    const timerId = window.setInterval(() => {
      void autoSyncHandlerRef.current(true);
    }, intervalMs);

    return () => {
      window.clearInterval(timerId);
    };
  }, [canRunSheetsAutoSync, sheetsAutoSync.intervalMinutes]);

  const handleToggleSheetsAutoSync = () => {
    setSheetsAutoSync((prev) => {
      const next: SheetsAutoSyncConfig = {
        ...prev,
        enabled: !prev.enabled,
      };
      saveSheetsAutoSyncConfig(next);
      return next;
    });
  };

  const handleSignIn = async (
    overrideEmail?: string,
    scopeMode: WorkspaceScopeMode = 'all'
  ) => {
    const emailHint = (overrideEmail ?? targetGoogleEmail).trim() || PRIMARY_WORKSPACE_EMAIL;
    setTargetGoogleEmail(emailHint);
    setPreferredWorkspaceEmail(emailHint);
    setIsLoggingIn(true);
    setAuthError(null);
    setCopiedDomain(false);
    try {
      const result = await googleWorkspaceSignIn(emailHint, { scopeMode });
      setGoogleUser(result.user);
      setAccessToken(result.accessToken);
      setNeedsAuth(false);
      if (scopeMode === 'core' || getLastWorkspaceScopeMode() === 'core') {
        setChatTransport('erp_local');
      } else {
        setChatTransport('google');
      }
    } catch (err: any) {
      console.error('Google Workspace sign-in error:', err);
      setAuthError(
        formatWorkspaceAuthError(err, emailHint, isUz ? 'uz' : 'ru')
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleCopyUnauthorizedDomain = async (domainText: string) => {
    try {
      await navigator.clipboard.writeText(domainText);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSignOut = async () => {
    await workspaceSignOut();
    setGoogleUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setChatTransport('google');
    setChatSpaces([]);
    setSelectedSpace(null);
    setChatMessages([]);
    setTaskLists([]);
    setTasks([]);
    setDocsList([]);
    setSelectedDocDetail(null);
    setSelectedDocMeta(null);
  };

  // =====================
  // DATA LOADERS
  // =====================

  const loadChatSpacesData = useCallback(
    async (transportOverride?: 'google' | 'erp_local') => {
      const mode = transportOverride || chatTransport;
      setChatLoading(true);
      setChatError(null);
      try {
        if (mode === 'erp_local') {
          const spaces = await listErpChatSpaces();
          setChatSpaces(spaces);
          setSelectedSpace((prev) => {
            if (prev && spaces.some((s) => s.name === prev.name)) {
              return spaces.find((s) => s.name === prev.name) || prev;
            }
            return spaces[0] || null;
          });
          return;
        }

        const token = await requireToken();
        if (!token) return;
        const spaces = await listChatSpaces(token);
        setChatSpaces(spaces);
        setSelectedSpace((prev) => {
          if (prev && spaces.some((s) => s.name === prev.name)) {
            return spaces.find((s) => s.name === prev.name) || prev;
          }
          return spaces[0] || null;
        });
      } catch (err: any) {
        if (mode === 'google' && err instanceof WorkspaceApiError && err.isUnauthorized) {
          setAccessToken(null);
          setNeedsAuth(true);
          return;
        }
        const isNotFound = err instanceof WorkspaceApiError ? err.isChatAppNotFound : false;
        const isDenied = err instanceof WorkspaceApiError ? err.isPermissionDenied : false;

        if (mode === 'google' && (isDenied || isNotFound)) {
          setChatTransport('erp_local');
          setChatError({
            message: err?.message || 'Google Chat API unavailable for personal account',
            isChatAppNotFound: isNotFound,
            isPermissionDenied: isDenied,
          });
          try {
            const erpSpaces = await listErpChatSpaces();
            setChatSpaces(erpSpaces);
            setSelectedSpace((prev) => {
              if (prev && erpSpaces.some((s) => s.name === prev.name)) {
                return erpSpaces.find((s) => s.name === prev.name) || prev;
              }
              return erpSpaces[0] || null;
            });
          } catch {
            // keep chatError visible
          }
          return;
        }

        setChatError({
          message: err?.message || 'Google Chat API error',
          isChatAppNotFound: isNotFound,
          isPermissionDenied: isDenied,
        });
      } finally {
        setChatLoading(false);
      }
    },
    [chatTransport, requireToken]
  );

  const loadMessagesForSpace = useCallback(
    async (spaceName: string, transportOverride?: 'google' | 'erp_local') => {
      const mode = transportOverride || chatTransport;
      setChatMessagesLoading(true);
      try {
        if (mode === 'erp_local') {
          const msgs = await listErpChatMessages(spaceName);
          setChatMessages(msgs);
          return;
        }

        const token = await requireToken();
        if (!token) return;
        const msgs = await listChatMessages(token, spaceName);
        setChatMessages(msgs);
      } catch (err: any) {
        if (mode === 'google' && err instanceof WorkspaceApiError && err.isUnauthorized) {
          setAccessToken(null);
          setNeedsAuth(true);
          return;
        }
        const isNotFound = err instanceof WorkspaceApiError ? err.isChatAppNotFound : false;
        const isDenied = err instanceof WorkspaceApiError ? err.isPermissionDenied : false;
        if (mode === 'google' && (isDenied || isNotFound)) {
          setChatTransport('erp_local');
          void loadChatSpacesData('erp_local');
          return;
        }
        setChatError({
          message: err?.message || 'Failed to load messages',
          isChatAppNotFound: isNotFound,
          isPermissionDenied: isDenied,
        });
      } finally {
        setChatMessagesLoading(false);
      }
    },
    [chatTransport, requireToken, loadChatSpacesData]
  );

  const loadTaskListsData = useCallback(async () => {
    const token = await requireToken();
    if (!token) return;
    setTasksLoading(true);
    setTasksError(null);
    try {
      const lists = await listTaskLists(token);
      setTaskLists(lists);
      const targetId =
        lists.find((l) => l.id === selectedTaskListId)?.id || lists[0]?.id || '';
      setSelectedTaskListId(targetId);
      if (targetId) {
        const items = await listTasks(token, targetId);
        setTasks(items);
      } else {
        setTasks([]);
      }
    } catch (err: any) {
      if (err instanceof WorkspaceApiError && err.isUnauthorized) {
        setAccessToken(null);
        setNeedsAuth(true);
        return;
      }
      setTasksError(err?.message || 'Google Tasks API error');
    } finally {
      setTasksLoading(false);
    }
  }, [requireToken, selectedTaskListId]);

  const loadTasksForList = useCallback(
    async (listId: string) => {
      const token = await requireToken();
      if (!token || !listId) return;
      setTasksLoading(true);
      setTasksError(null);
      try {
        const items = await listTasks(token, listId);
        setTasks(items);
      } catch (err: any) {
        if (err instanceof WorkspaceApiError && err.isUnauthorized) {
          setAccessToken(null);
          setNeedsAuth(true);
          return;
        }
        setTasksError(err?.message || 'Failed to load tasks');
      } finally {
        setTasksLoading(false);
      }
    },
    [requireToken]
  );

  const loadDocsData = useCallback(
    async (query?: string) => {
      const token = await requireToken();
      if (!token) return;
      setDocsLoading(true);
      setDocsError(null);
      try {
        const files = await listGoogleDocs(token, query);
        setDocsList(files);
      } catch (err: any) {
        if (err instanceof WorkspaceApiError && err.isUnauthorized) {
          setAccessToken(null);
          setNeedsAuth(true);
          return;
        }
        setDocsError(err?.message || 'Google Docs / Drive API error');
      } finally {
        setDocsLoading(false);
      }
    },
    [requireToken]
  );

  const handleOpenDoc = useCallback(
    async (docSummary: DriveDocSummary) => {
      const token = await requireToken();
      if (!token) return;
      setSelectedDocMeta(docSummary);
      setIsEditingDoc(false);
      setDocContentLoading(true);
      setDocsError(null);
      try {
        const detail = await getGoogleDoc(token, docSummary.id);
        setSelectedDocDetail(detail);
        setDocDraftText(extractDocPlainText(detail).text);
      } catch (err: any) {
        if (err instanceof WorkspaceApiError && err.isUnauthorized) {
          setAccessToken(null);
          setNeedsAuth(true);
          return;
        }
        setDocsError(err?.message || 'Failed to read document');
      } finally {
        setDocContentLoading(false);
      }
    },
    [requireToken]
  );

  // Load active service data whenever accessToken or activeService changes
  useEffect(() => {
    if (activeService === 'chat' && chatTransport === 'erp_local') {
      void loadChatSpacesData('erp_local');
      return;
    }
    if (!accessToken || needsAuth) return;
    if (activeService === 'chat') {
      void loadChatSpacesData();
    } else if (activeService === 'tasks') {
      void loadTaskListsData();
    } else if (activeService === 'docs') {
      void loadDocsData(docsSearch);
    }
  }, [accessToken, needsAuth, activeService, chatTransport]);

  useEffect(() => {
    if (activeService !== 'chat' || !selectedSpace) return;
    if (chatTransport === 'erp_local' || (accessToken && !needsAuth)) {
      void loadMessagesForSpace(selectedSpace.name);
    }
  }, [accessToken, needsAuth, activeService, selectedSpace, chatTransport, loadMessagesForSpace]);

  // Execute confirmed mutation
  const handleConfirmExecute = async () => {
    if (!pendingConfirm) return;
    const needsToken = pendingConfirm.requiresGoogleToken !== false;
    let token = accessToken || (await getWorkspaceAccessToken()) || '';
    if (needsToken && !token) {
      setNeedsAuth(true);
      setPendingConfirm(null);
      return;
    }
    setIsExecutingAction(true);
    try {
      await pendingConfirm.execute(token);
      setPendingConfirm(null);
    } catch (err: any) {
      if (needsToken && err instanceof WorkspaceApiError && err.isUnauthorized) {
        setAccessToken(null);
        setNeedsAuth(true);
        setPendingConfirm(null);
        return;
      }
      showNotice('error', err?.message || 'Operation failed');
    } finally {
      setIsExecutingAction(false);
    }
  };

  // =====================
  // MUTATION REQUESTS (ALL GATED BY CONFIRMATION MODAL)
  // =====================

  const requestSendChatMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSpace || !newMessageText.trim()) return;
    const text = newMessageText.trim();
    const spaceLabel = selectedSpace.displayName || selectedSpace.name;
    const isErpLocal = chatTransport === 'erp_local';

    setPendingConfirm({
      title: isErpLocal
        ? isUz
          ? 'ERP Team Chat xabarini yuborish'
          : 'Отправить сообщение в чат ERP'
        : isUz
          ? 'Google Chat xabarini yuborish'
          : 'Отправить сообщение в Google Chat',
      description: isErpLocal
        ? isUz
          ? `"${spaceLabel}" xonasiga xabar yuborilsinmi?`
          : `Отправить сообщение в комнату "${spaceLabel}"?`
        : isUz
          ? `"${spaceLabel}" xonasiga Google hisobingiz nomidan xabar yuborilsinmi?`
          : `Отправить сообщение в пространство "${spaceLabel}" от вашего имени?`,
      previewText: text,
      confirmLabel: isUz ? 'Yuborishni tasdiqlash' : 'Подтвердить отправку',
      variant: 'primary',
      requiresGoogleToken: !isErpLocal,
      execute: async (token) => {
        if (isErpLocal) {
          await sendErpChatMessage(selectedSpace.name, text);
        } else {
          await sendChatMessage(token, selectedSpace.name, text);
        }
        setNewMessageText('');
        await loadMessagesForSpace(selectedSpace.name);
        showNotice(
          'success',
          isErpLocal
            ? isUz
              ? 'Xabar ERP Team Chatga yuborildi'
              : 'Сообщение отправлено в чат ERP'
            : isUz
              ? 'Xabar Google Chatga yuborildi'
              : 'Сообщение отправлено в Google Chat'
        );
      },
    });
  };

  const requestCreateChatSpace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSpaceName.trim()) return;
    const name = newSpaceName.trim();
    const isErpLocal = chatTransport === 'erp_local';

    setPendingConfirm({
      title: isErpLocal
        ? isUz
          ? 'Yangi ERP Team Chat xonasi yaratish'
          : 'Создать комнату чата ERP'
        : isUz
          ? 'Yangi Google Chat xonasi yaratish'
          : 'Создать пространство Google Chat',
      description: isErpLocal
        ? isUz
          ? `"${name}" nomli yangi ERP chat xonasi yaratilsinmi?`
          : `Создать новую комнату чата ERP с названием "${name}"?`
        : isUz
          ? `"${name}" nomli yangi Google Chat xonasi (Space) yaratilsinmi?`
          : `Создать новое пространство Google Chat с названием "${name}"?`,
      confirmLabel: isUz ? 'Yaratishni tasdiqlash' : 'Подтвердить создание',
      variant: 'primary',
      requiresGoogleToken: !isErpLocal,
      execute: async (token) => {
        const created = isErpLocal
          ? await createErpChatSpace(name)
          : await createChatSpace(token, name);
        setNewSpaceName('');
        setShowNewSpaceForm(false);
        await loadChatSpacesData();
        setSelectedSpace(created);
        showNotice(
          'success',
          isUz ? `"${name}" xonasi yaratildi` : `Пространство "${name}" создано`
        );
      },
    });
  };

  const requestDeleteChatMessage = (msg: ChatMessage) => {
    const preview = msg.text || msg.formattedText || msg.name;
    const isErpLocal = chatTransport === 'erp_local';
    setPendingConfirm({
      title: isErpLocal
        ? isUz
          ? 'ERP Team Chat xabarini o‘chirish'
          : 'Удалить сообщение из чата ERP'
        : isUz
          ? 'Google Chat xabarini o‘chirish'
          : 'Удалить сообщение Google Chat',
      description: isErpLocal
        ? isUz
          ? 'Ushbu xabar ERP chat xonasidan o‘chirilsinmi?'
          : 'Вы уверены, что хотите удалить это сообщение из чата ERP?'
        : isUz
          ? 'Ushbu xabar Google Chat xonasidan butunlay o‘chirilsinmi?'
          : 'Вы уверены, что хотите удалить это сообщение из Google Chat?',
      previewText: preview,
      confirmLabel: isUz ? 'O‘chirishni tasdiqlash' : 'Подтвердить удаление',
      variant: 'danger',
      requiresGoogleToken: !isErpLocal,
      execute: async (token) => {
        if (isErpLocal) {
          await deleteErpChatMessage(msg.name);
        } else {
          await deleteChatMessage(token, msg.name);
        }
        if (selectedSpace) {
          await loadMessagesForSpace(selectedSpace.name);
        }
        showNotice('success', isUz ? 'Xabar o‘chirildi' : 'Сообщение удалено');
      },
    });
  };

  const requestCreateTaskList = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskListTitle.trim()) return;
    const title = newTaskListTitle.trim();
    setPendingConfirm({
      title: isUz ? 'Yangi vazifalar ro‘yxatini yaratish' : 'Создать список задач Google Tasks',
      description: isUz
        ? `Google Tasks hisobingizda "${title}" nomli yangi ro‘yxat yaratilsinmi?`
        : `Создать новый список "${title}" в Google Tasks?`,
      confirmLabel: isUz ? 'Yaratish' : 'Создать',
      variant: 'primary',
      execute: async (token) => {
        const created = await createTaskList(token, title);
        setNewTaskListTitle('');
        setShowNewTaskListForm(false);
        setSelectedTaskListId(created.id);
        await loadTaskListsData();
        showNotice('success', isUz ? `"${title}" ro‘yxati yaratildi` : `Список "${title}" создан`);
      },
    });
  };

  const handleToggleAutoSync = (nextEnabled: boolean) => {
    const targetList =
      taskLists.find((l) => l.id === (syncConfig.taskListId || selectedTaskListId)) ||
      taskLists[0];

    if (nextEnabled && !targetList) {
      showNotice(
        'error',
        isUz
          ? 'Avval Google Tasks ro‘yxatini tanlang yoki yarating.'
          : 'Сначала выберите или создайте список Google Tasks.'
      );
      return;
    }

    const updatedConfig: OrderTaskSyncConfig = {
      ...syncConfig,
      enabled: nextEnabled,
      taskListId: targetList ? targetList.id : syncConfig.taskListId,
      taskListTitle: targetList ? targetList.title : syncConfig.taskListTitle,
    };
    saveOrderTaskSyncConfig(updatedConfig);
    setSyncConfig(updatedConfig);

    if (nextEnabled && targetList) {
      requestSyncActiveOrders(targetList.id, targetList.title);
    } else {
      showNotice(
        'success',
        isUz ? 'Avtomatik buyurtma sinxronizatsiyasi o‘chirildi' : 'Фоновая синхронизация отключена'
      );
    }
  };

  const handleChangeSyncList = (listId: string) => {
    const found = taskLists.find((l) => l.id === listId);
    if (!found) return;
    const updated: OrderTaskSyncConfig = {
      ...syncConfig,
      taskListId: found.id,
      taskListTitle: found.title,
    };
    saveOrderTaskSyncConfig(updated);
    setSyncConfig(updated);
  };

  const requestSyncActiveOrders = (listIdOverride?: string, listTitleOverride?: string) => {
    const targetListId = listIdOverride || syncConfig.taskListId || selectedTaskListId;
    const targetListTitle =
      listTitleOverride ||
      taskLists.find((l) => l.id === targetListId)?.title ||
      syncConfig.taskListTitle ||
      'Google Tasks';

    if (!targetListId) {
      showNotice(
        'error',
        isUz ? 'Avval vazifalar ro‘yxatini tanlang.' : 'Сначала выберите список задач.'
      );
      return;
    }

    const activeChanges = detectOrderTaskSyncChanges(
      {},
      orders,
      syncMappings,
      targetListId,
      { includeAllActiveTargetOrders: true }
    );

    if (activeChanges.length === 0) {
      showNotice(
        'success',
        isUz
          ? 'Barcha faol "Tikuv" va "Qadoqlash" buyurtmalari allaqachon sinxronlangan.'
          : 'Все активные заказы этапов «Tikuv» и «Qadoqlash» уже синхронизированы.'
      );
      return;
    }

    const preview = activeChanges
      .slice(0, 12)
      .map(
        (c) =>
          `${c.action === 'create' ? '[+]' : '[~]'} ${c.payload.title}`
      )
      .join('\n');

    setPendingConfirm({
      title: isUz
        ? `Buyurtmalarni Google Tasks bilan sinxronlash (${activeChanges.length})`
        : `Синхронизация заказов с Google Tasks (${activeChanges.length})`,
      description: isUz
        ? `"${targetListTitle}" ro‘yxatida "Tikuv" va "Qadoqlash" bosqichidagi ${activeChanges.length} ta buyurtma uchun vazifalar yaratiladi yoki yangilanadi.`
        : `В списке «${targetListTitle}» будут созданы или обновлены задачи для ${activeChanges.length} заказов на этапах «Tikuv» и «Qadoqlash».`,
      previewText:
        preview +
        (activeChanges.length > 12
          ? `\n... +${activeChanges.length - 12} ${isUz ? 'ta boshqa' : 'ещё'}`
          : ''),
      confirmLabel: isUz ? 'Sinxronlashni tasdiqlash' : 'Подтвердить синхронизацию',
      variant: 'primary',
      execute: async (token) => {
        const { updatedMappings, syncedCount } = await executeOrderTaskSyncBatch(
          token,
          targetListId,
          activeChanges,
          syncMappings
        );
        saveOrderTaskMappings(updatedMappings);
        savePendingSyncQueue([]);
        saveOrderTaskSyncConfig({
          enabled: true,
          taskListId: targetListId,
          taskListTitle: targetListTitle,
          lastSyncedAt: new Date().toISOString(),
        });
        await loadTasksForList(targetListId);
        showNotice(
          'success',
          isUz
            ? `${syncedCount} ta buyurtma Google Tasks bilan sinxronlandi`
            : `Синхронизировано заказов с Google Tasks: ${syncedCount}`
        );
      },
    });
  };

  const requestCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTaskListId || !newTaskTitle.trim()) return;
    const title = newTaskTitle.trim();
    const notes = newTaskNotes.trim();
    const due = newTaskDue.trim();

    setPendingConfirm({
      title: isUz ? 'Yangi Google Task qo‘shish' : 'Создать задачу в Google Tasks',
      description: isUz
        ? `Tanlangan ro‘yxatga "${title}" vazifasi qo‘shilsinmi?`
        : `Добавить задачу "${title}" в выбранный список?`,
      previewText: [title, notes, due ? `Muddat / Срок: ${due}` : ''].filter(Boolean).join('\n'),
      confirmLabel: isUz ? 'Qo‘shishni tasdiqlash' : 'Подтвердить добавление',
      variant: 'primary',
      execute: async (token) => {
        await createTask(token, selectedTaskListId, { title, notes, due });
        setNewTaskTitle('');
        setNewTaskNotes('');
        setNewTaskDue('');
        await loadTasksForList(selectedTaskListId);
        showNotice('success', isUz ? 'Vazifa qo‘shildi' : 'Задача добавлена');
      },
    });
  };

  const requestToggleTask = (task: GoogleTaskItem) => {
    if (!selectedTaskListId) return;
    const nextStatus = task.status === 'completed' ? 'needsAction' : 'completed';
    setPendingConfirm({
      title: isUz ? 'Vazifa holatini o‘zgartirish' : 'Изменить статус задачи',
      description:
        nextStatus === 'completed'
          ? isUz
            ? `"${task.title}" vazifasi bajarildi deb belgilansinmi?`
            : `Отметить задачу "${task.title}" как выполненную?`
          : isUz
            ? `"${task.title}" vazifasi qayta faol holatga o‘tkazilsinmi?`
            : `Вернуть задачу "${task.title}" в активные?`,
      confirmLabel: isUz ? 'Tasdiqlash' : 'Подтвердить',
      variant: 'primary',
      execute: async (token) => {
        await updateTask(token, selectedTaskListId, task.id, { status: nextStatus });
        await loadTasksForList(selectedTaskListId);
        showNotice(
          'success',
          isUz ? 'Vazifa holati yangilandi' : 'Статус задачи обновлен'
        );
      },
    });
  };

  const requestSaveEditedTask = (taskId: string) => {
    if (!selectedTaskListId || !editingTaskTitle.trim()) return;
    const title = editingTaskTitle.trim();
    const notes = editingTaskNotes.trim();
    const due = editingTaskDue.trim();

    setPendingConfirm({
      title: isUz ? 'Google Task vazifasini yangilash' : 'Обновить задачу Google Tasks',
      description: isUz
        ? `"${title}" vazifasidagi o‘zgarishlar Google Tasksga saqlansinmi?`
        : `Сохранить изменения для задачи "${title}" в Google Tasks?`,
      previewText: [title, notes, due].filter(Boolean).join('\n'),
      confirmLabel: isUz ? 'Saqlash' : 'Сохранить',
      variant: 'primary',
      execute: async (token) => {
        await updateTask(token, selectedTaskListId, taskId, { title, notes, due });
        setEditingTaskId(null);
        await loadTasksForList(selectedTaskListId);
        showNotice('success', isUz ? 'Vazifa yangilandi' : 'Задача обновлена');
      },
    });
  };

  const requestDeleteTask = (task: GoogleTaskItem) => {
    if (!selectedTaskListId) return;
    setPendingConfirm({
      title: isUz ? 'Google Task vazifasini o‘chirish' : 'Удалить задачу Google Tasks',
      description: isUz
        ? `"${task.title}" vazifasi Google Tasksdan butunlay o‘chirilsinmi?`
        : `Удалить задачу "${task.title}" из Google Tasks безвозвратно?`,
      confirmLabel: isUz ? 'O‘chirish' : 'Удалить',
      variant: 'danger',
      execute: async (token) => {
        await deleteTask(token, selectedTaskListId, task.id);
        await loadTasksForList(selectedTaskListId);
        showNotice('success', isUz ? 'Vazifa o‘chirildi' : 'Задача удалена');
      },
    });
  };

  const requestCreateGoogleDoc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDocTitle.trim()) return;
    const title = newDocTitle.trim();
    const body = newDocBody;

    setPendingConfirm({
      title: isUz ? 'Yangi Google Docs hujjati yaratish' : 'Создать новый документ Google Docs',
      description: isUz
        ? `Google Drive hisobingizda "${title}" nomli yangi Google Docs hujjati yaratilsinmi?`
        : `Создать новый документ "${title}" в вашем Google Docs?`,
      previewText: body ? body.slice(0, 260) + (body.length > 260 ? '…' : '') : undefined,
      confirmLabel: isUz ? 'Hujjat yaratish' : 'Создать документ',
      variant: 'primary',
      execute: async (token) => {
        const created = await createGoogleDoc(token, title, body);
        setShowNewDocModal(false);
        setNewDocTitle('');
        setNewDocBody('');
        await loadDocsData(docsSearch);
        const summary: DriveDocSummary = {
          id: created.documentId,
          name: created.title,
          webViewLink: getGoogleDocWebUrl(created.documentId),
        };
        setSelectedDocMeta(summary);
        setSelectedDocDetail(created);
        setDocDraftText(extractDocPlainText(created).text);
        showNotice('success', isUz ? `"${title}" hujjati yaratildi` : `Документ "${title}" создан`);
      },
    });
  };

  const requestAppendToDoc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDocDetail || !docAppendText.trim()) return;
    const textToAdd = docAppendText.trim();
    const docId = selectedDocDetail.documentId;
    const docTitle = selectedDocDetail.title;

    setPendingConfirm({
      title: isUz ? 'Google Docs hujjatiga matn qo‘shish' : 'Добавить текст в Google Docs',
      description: isUz
        ? `"${docTitle}" hujjati oxiriga quyidagi matn qo‘shilsinmi?`
        : `Добавить следующий текст в конец документа "${docTitle}"?`,
      previewText: textToAdd,
      confirmLabel: isUz ? 'Qo‘shishni tasdiqlash' : 'Подтвердить',
      variant: 'primary',
      execute: async (token) => {
        const updated = await appendTextToGoogleDoc(token, docId, textToAdd);
        setSelectedDocDetail(updated);
        setDocDraftText(extractDocPlainText(updated).text);
        setDocAppendText('');
        showNotice('success', isUz ? 'Matn hujjatga qo‘shildi' : 'Текст добавлен в документ');
      },
    });
  };

  const requestOverwriteDocContent = () => {
    if (!selectedDocDetail) return;
    const docId = selectedDocDetail.documentId;
    const docTitle = selectedDocDetail.title;
    const nextText = docDraftText;

    setPendingConfirm({
      title: isUz ? 'Google Docs hujjatini yangilash' : 'Обновить содержимое Google Docs',
      description: isUz
        ? `"${docTitle}" hujjatining matni yangi tahrir bilan almashtirilsinmi?`
        : `Перезаписать содержимое документа "${docTitle}" новым текстом?`,
      previewText: nextText.slice(0, 300) + (nextText.length > 300 ? '…' : ''),
      confirmLabel: isUz ? 'Yangilashni tasdiqlash' : 'Подтвердить обновление',
      variant: 'primary',
      execute: async (token) => {
        const updated = await replaceGoogleDocContent(token, docId, nextText);
        setSelectedDocDetail(updated);
        setDocDraftText(extractDocPlainText(updated).text);
        setIsEditingDoc(false);
        showNotice('success', isUz ? 'Hujjat yangilandi' : 'Документ обновлен');
      },
    });
  };

  const requestTrashDoc = (docSummary: DriveDocSummary) => {
    setPendingConfirm({
      title: isUz ? 'Google Docs hujjatini savatga o‘tkazish' : 'Переместить документ в корзину',
      description: isUz
        ? `"${docSummary.name}" hujjati Google Drive savatiga (Trash) o‘tkazilsinmi?`
        : `Переместить документ "${docSummary.name}" в корзину Google Drive?`,
      confirmLabel: isUz ? 'Savatga o‘tkazish' : 'В корзину',
      variant: 'danger',
      execute: async (token) => {
        await trashGoogleDoc(token, docSummary.id);
        if (selectedDocDetail?.documentId === docSummary.id) {
          setSelectedDocDetail(null);
          setSelectedDocMeta(null);
        }
        await loadDocsData(docsSearch);
        showNotice(
          'success',
          isUz ? 'Hujjat savatga o‘tkazildi' : 'Документ перемещен в корзину'
        );
      },
    });
  };

  // Formal production report Google Doc builder
  const handleOpenFormalOrderReportBuilder = () => {
    if (reportOrderChoices.length === 0) {
      showNotice(
        'error',
        isUz
          ? 'Hisobot yaratish uchun kamida bitta buyurtma kerak.'
          : 'Для формирования отчёта необходим хотя бы один заказ.'
      );
      return;
    }
    if (!selectedReportOrderKey && reportOrderChoices[0]) {
      setSelectedReportOrderKey(reportOrderChoices[0].orderKey);
    }
    setCustomReportTitle('');
    setShowOrderReportModal(true);
  };

  const requestCreateFormalOrderDoc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrderReportModel) return;
    const snapshot = activeOrderReportModel;

    setPendingConfirm({
      title: isUz
        ? `Rasmiy ishlab chiqarish hisoboti yaratish (${snapshot.orderNo})`
        : `Создать официальный производственный отчёт (${snapshot.orderNo})`,
      description: isUz
        ? `Google Docs hisobingizda "${snapshot.orderNo}" buyurtmasi uchun holat, ranglar kesimi va o‘lcham matritsalari jadvallari bilan rasmiy hujjat yaratilsinmi?`
        : `Создать в вашем Google Docs структурированный документ по заказу «${snapshot.orderNo}» со статусами, разбивкой по цветам и размерными матрицами?`,
      previewText: buildFormalReportConfirmationPreview(snapshot, lang),
      confirmLabel: isUz ? 'Google Doc yaratish' : 'Создать Google Doc',
      variant: 'primary',
      execute: async (token) => {
        const { document, summary } = await generateProductionReportFromOrder(
          token,
          {
            model: snapshot,
            lang,
          }
        );
        setShowOrderReportModal(false);
        setCustomReportTitle('');
        await loadDocsData(docsSearch);
        setSelectedDocMeta(summary);
        setSelectedDocDetail(document);
        setDocDraftText(extractDocPlainText(document).text);
        showNotice(
          'success',
          isUz
            ? `"${document.title}" rasmiy hisoboti Google Docs’da yaratildi`
            : `Официальный отчёт «${document.title}» создан в Google Docs`
        );
      },
    });
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (taskFilter === 'active') return t.status !== 'completed';
      if (taskFilter === 'completed') return t.status === 'completed';
      return true;
    });
  }, [tasks, taskFilter]);

  const docPlainText = useMemo(
    () => (selectedDocDetail ? extractDocPlainText(selectedDocDetail).text : ''),
    [selectedDocDetail]
  );

  return (
    <div className="space-y-4">
      {/* Top Workspace Header */}
      <div className="bg-slate-900/85 border border-white/10 rounded-2xl p-4 sm:p-5 backdrop-blur-md shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg sm:text-xl font-black text-white tracking-tight">
              Google Workspace
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              Tasks • Sheets • Docs • Chat
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {isUz
              ? 'Google Sheets jadvallaridan ERP ga ma’lumot tortish, vazifalar ro‘yxati, hujjatlar va jamoaviy chatni boshqaring.'
              : 'Импорт таблиц Google Sheets в ERP, управление задачами, документами и корпоративным чатом.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!needsAuth && accessToken && googleUser ? (
            <>
              <div className="flex items-center gap-2 bg-slate-950/80 border border-emerald-500/30 rounded-xl px-3 py-1.5">
                {googleUser.photoURL ? (
                  <img
                    src={googleUser.photoURL}
                    alt={googleUser.displayName || 'Google User'}
                    className="w-6 h-6 rounded-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                )}
                <div className="text-left leading-tight">
                  <div className="text-xs font-bold text-slate-100">
                    {googleUser.displayName || googleUser.email}
                  </div>
                  {googleUser.displayName && googleUser.email && (
                    <div className="text-[10px] text-slate-400 font-mono">
                      {googleUser.email}
                    </div>
                  )}
                </div>
              </div>

              {googleUser.email?.toLowerCase() !== PRIMARY_WORKSPACE_EMAIL && (
                <button
                  type="button"
                  onClick={() => void handleSignIn(PRIMARY_WORKSPACE_EMAIL)}
                  disabled={isLoggingIn}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <span>
                    {isUz
                      ? `${PRIMARY_WORKSPACE_EMAIL} ni ulash`
                      : `Подключить ${PRIMARY_WORKSPACE_EMAIL}`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handlePullDataFromSheets(false)}
                disabled={isPullingFromSheets}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-black rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/40 shadow-lg shadow-emerald-950/40 transition-colors cursor-pointer disabled:opacity-60"
                title={
                  linkedSheetSource?.spreadsheetTitle
                    ? `${linkedSheetSource.spreadsheetTitle}${linkedSheetSource.sheetTitle ? ` (${linkedSheetSource.sheetTitle})` : ''}`
                    : isUz
                      ? 'Google Sheets / CSV jadvaldan buyurtma va ombor qatorlarini fon rejimida tortib olish'
                      : 'Фоновая загрузка строк заказов и склада из Google Sheets / CSV в ERP'
                }
              >
                {isPullingFromSheets ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                )}
                <span>
                  {isPullingFromSheets
                    ? isUz
                      ? 'Yuklanmoqda...'
                      : 'Загрузка...'
                    : 'Pull Data from Sheets'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleSheetsAutoSync}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-[11px] font-bold rounded-xl border transition-colors cursor-pointer ${
                  sheetsAutoSync.enabled
                    ? 'bg-emerald-950/80 hover:bg-emerald-900/80 text-emerald-200 border-emerald-500/40'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-400 border-white/10'
                }`}
                title={
                  nextSheetsSyncAt
                    ? `${isUz ? 'Keyingi sinxron:' : 'Следующая автосинхр:'} ${new Date(
                        nextSheetsSyncAt
                      ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : isUz
                      ? 'Google Sheets fon sinxronizatsiyasini (har 30 daqiqa) yoqish/o‘chirish'
                      : 'Вкл/Выкл фоновую синхронизацию Google Sheets каждые 30 минут'
                }
              >
                <Clock className={`w-3.5 h-3.5 ${sheetsAutoSync.enabled ? 'text-emerald-400' : 'text-slate-500'}`} />
                <span>
                  {sheetsAutoSync.enabled
                    ? isUz
                      ? 'Avto (30 daq): ON'
                      : 'Авто (30 мин): ВКЛ'
                    : isUz
                      ? 'Avto (30 daq): OFF'
                      : 'Авто (30 мин): ВЫКЛ'}
                </span>
                {sheetsAutoSync.lastSyncAt && (
                  <span className="hidden xl:inline font-mono text-[10px] text-emerald-300/80">
                    •{' '}
                    {new Date(sheetsAutoSync.lastSyncAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (activeService === 'chat') void loadChatSpacesData();
                  if (activeService === 'tasks') void loadTaskListsData();
                  if (activeService === 'docs') void loadDocsData(docsSearch);
                  if (activeService === 'sheets') void handlePullDataFromSheets(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{isUz ? 'Yangilash' : 'Обновить'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSignIn()}
                disabled={isLoggingIn}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 transition-colors cursor-pointer disabled:opacity-50"
              >
                <span>{isUz ? 'Hisobni almashtirish' : 'Сменить аккаунт'}</span>
              </button>

              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{isUz ? 'Google’dan chiqish' : 'Выйти из Google'}</span>
              </button>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {linkedSheetSource?.sourceType === 'csv' && linkedSheetSource.csvUrl && (
                <>
                  <button
                    type="button"
                    onClick={() => void handlePullDataFromSheets(false)}
                    disabled={isPullingFromSheets}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-black rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/40 shadow transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {isPullingFromSheets ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowDownToLine className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isPullingFromSheets
                        ? isUz
                          ? 'Yuklanmoqda...'
                          : 'Загрузка...'
                        : 'Pull Data from Sheets'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleSheetsAutoSync}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-[11px] font-bold rounded-xl border transition-colors cursor-pointer ${
                      sheetsAutoSync.enabled
                        ? 'bg-emerald-950/80 text-emerald-200 border-emerald-500/40'
                        : 'bg-slate-800 text-slate-400 border-white/10'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>{sheetsAutoSync.enabled ? '30m: ON' : '30m: OFF'}</span>
                  </button>
                </>
              )}
              <GoogleSignInMaterialButton
                onClick={() => void handleSignIn()}
                disabled={isLoggingIn}
                label={isLoggingIn ? (isUz ? 'Kirilmoqda...' : 'Вход...') : 'Sign in with Google'}
              />
            </div>
          )}
        </div>
      </div>

      {/* Global action banner */}
      {actionBanner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-semibold flex items-center justify-between gap-3 ${
            actionBanner.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/70 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{actionBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Unauthenticated Gate */}
      {needsAuth || !accessToken ? (
        <div className="bg-slate-900/85 border border-white/10 rounded-2xl p-6 sm:p-10 backdrop-blur-md shadow-xl flex flex-col items-center text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center mb-4">
            <ShieldAlert className="w-6 h-6 text-cyan-300" />
          </div>
          <h2 className="text-lg font-black text-white">
            {isUz ? 'Google Workspace hisobini ulang' : 'Подключите аккаунт Google Workspace'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 mt-2 max-w-lg leading-relaxed">
            {isUz
              ? 'Google Chat xonalari, Google Tasks vazifalari va Google Docs hujjatlaridan foydalanish uchun Google hisobingiz orqali kiring. Barcha o‘zgartirish va o‘chirish amallari oldindan tasdiqingiz bilan bajariladi.'
              : 'Войдите через Google, чтобы работать с пространствами Google Chat, списками задач Google Tasks и документами Google Docs. Все изменения и удаления выполняются только после вашего подтверждения.'}
          </p>

          <div className="mt-5 w-full max-w-md space-y-2 text-left">
            <label className="block text-[11px] font-bold text-slate-300">
              {isUz ? 'Ulanadigan Google hisob (Email):' : 'Подключаемый аккаунт Google (Email):'}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="email"
                value={targetGoogleEmail}
                onChange={(e) => setTargetGoogleEmail(e.target.value)}
                placeholder={PRIMARY_WORKSPACE_EMAIL}
                className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
              {targetGoogleEmail.trim().toLowerCase() !== PRIMARY_WORKSPACE_EMAIL && (
                <button
                  type="button"
                  onClick={() => setTargetGoogleEmail(PRIMARY_WORKSPACE_EMAIL)}
                  className="px-2.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-[11px] font-mono text-cyan-200 cursor-pointer shrink-0"
                >
                  {PRIMARY_WORKSPACE_EMAIL}
                </button>
              )}
            </div>
            <p className="text-[11px] text-amber-200/85 leading-relaxed">
              {isUz
                ? 'Eslatma (403 access_denied): Ilova Google’da "Testing" rejimida bo‘lgani uchun yangi Gmail (masalan, officeteambe@gmail.com) bilan kirishdan oldin uni Test users ro‘yxatiga qo‘shish kerak: '
                : 'Примечание (403 access_denied): Пока приложение в режиме Testing, новый Gmail нужно добавить в список Test users: '}
              <a
                href={WORKSPACE_OAUTH_CONSENT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-300 underline font-bold"
              >
                {isUz ? 'Google Cloud Console → Audience → Test users' : 'Google Cloud Console → Audience → Test users'}
              </a>
            </p>
          </div>

          {authError && (
            <div className="mt-4 w-full max-w-md bg-rose-950/70 border border-rose-500/40 text-rose-200 rounded-xl px-4 py-3 text-xs text-left space-y-2.5">
              <p className="leading-relaxed">{authError.message}</p>
              {authError.isUnauthorizedDomain && authError.unauthorizedHost && (
                <div className="bg-slate-950/80 border border-rose-500/30 rounded-lg p-2 flex items-center justify-between gap-2">
                  <code className="text-[11px] font-mono text-amber-300 truncate">
                    {authError.unauthorizedHost}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyUnauthorizedDomain(authError.unauthorizedHost!)}
                    className="px-2 py-1 rounded bg-cyan-600/30 hover:bg-cyan-600/50 text-cyan-200 text-[10px] font-bold cursor-pointer shrink-0"
                  >
                    {copiedDomain
                      ? isUz
                        ? 'Nusxalandi'
                        : 'Скопировано'
                      : isUz
                        ? 'Domenni nusxalash'
                        : 'Копировать домен'}
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                {authError.isUnauthorizedDomain && (
                  <a
                    href={WORKSPACE_AUTHORIZED_DOMAINS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-emerald-300 underline font-bold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Firebase → Authorized Domains</span>
                  </a>
                )}
                {authError.needsTestUserHint && (
                  <a
                    href={WORKSPACE_OAUTH_CONSENT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-cyan-300 underline font-bold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Cloud Console → Test Users</span>
                  </a>
                )}
                {authError.isIpLoopback && typeof window !== 'undefined' && (
                  <a
                    href={window.location.href.replace('127.0.0.1', 'localhost')}
                    className="inline-flex items-center gap-1.5 text-amber-300 underline font-bold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{isUz ? 'localhost da ochish' : 'Открыть на localhost'}</span>
                  </a>
                )}
                {authError.suggestCoreScopes && (
                  <button
                    type="button"
                    onClick={() => void handleSignIn(undefined, 'core')}
                    disabled={isLoggingIn}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/45 border border-emerald-400/40 text-emerald-200 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                  >
                    <span>
                      {isUz
                        ? 'Sheets / Drive / Docs / Tasks bilan kirish'
                        : 'Войти (Sheets / Drive / Docs / Tasks)'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <GoogleSignInMaterialButton
              onClick={() => void handleSignIn(undefined, 'all')}
              disabled={isLoggingIn}
              label={
                isLoggingIn
                  ? isUz
                    ? 'Kirilmoqda...'
                    : 'Вход...'
                  : `Sign in with Google (${targetGoogleEmail.trim() || PRIMARY_WORKSPACE_EMAIL})`
              }
            />
          </div>
        </div>
      ) : (
        <>
          {/* Service Switcher */}
          <div className="flex flex-wrap items-center gap-2 bg-slate-900/80 border border-white/10 rounded-2xl p-1.5 backdrop-blur-md">
            <button
              type="button"
              onClick={() => setActiveService('tasks')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeService === 'tasks'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
              }`}
            >
              <CheckSquare className="w-4 h-4" />
              <span>Google Tasks</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveService('sheets')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeService === 'sheets'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Google Sheets</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveService('docs')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeService === 'docs'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>Google Docs</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveService('chat')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeService === 'chat'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Google Chat</span>
            </button>
          </div>

          {/* ===================== */}
          {/* TAB 0: GOOGLE SHEETS  */}
          {/* ===================== */}
          {activeService === 'sheets' && (
            <GoogleSheetsErpSyncPanel
              accessToken={accessToken}
              lang={lang}
              ledgerRows={ledgerRows}
              onRequestConfirm={(req) => setPendingConfirm(req)}
              onShowNotice={showNotice}
              onUnauthorized={() => setNeedsAuth(true)}
              onNavigateToOrders={onNavigateToOrders}
            />
          )}

          {/* ===================== */}
          {/* TAB 1: GOOGLE TASKS   */}
          {/* ===================== */}
          {activeService === 'tasks' && (
            <div className="space-y-4">
              {/* Tex ERP Order Status -> Google Tasks Background Sync Card */}
              <div className="bg-slate-900/85 border border-cyan-500/30 rounded-2xl p-4 backdrop-blur-md flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xs sm:text-sm font-black text-white">
                      {isUz
                        ? 'Buyurtmalarni Google Tasks bilan sinxronlash (Tikuv / Qadoqlash)'
                        : 'Синхронизация заказов с Google Tasks (Tikuv / Qadoqlash)'}
                    </h3>
                    <span
                      className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md border ${
                        syncConfig.enabled
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 border-white/10'
                      }`}
                    >
                      {syncConfig.enabled
                        ? isUz
                          ? 'FON REJIMI: YOQILGAN'
                          : 'ФОН: ВКЛЮЧЕН'
                        : isUz
                          ? 'FON REJIMI: O‘CHIQ'
                          : 'ФОН: ВЫКЛЮЧЕН'}
                    </span>
                    {pendingSyncCount > 0 && (
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        {pendingSyncCount} {isUz ? 'ta kutilmoqda' : 'в очереди'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {isUz
                      ? 'Buyurtma holati "Tikuv" yoki "Qadoqlash" bosqichiga o‘tganda tanlangan Google Tasks ro‘yxatida avtomatik vazifa yaratish/yangilash uchun sinxronlashni yoqing.'
                      : 'При переходе заказа в «Tikuv» или «Qadoqlash» система подготовит создание или обновление задачи в выбранном списке Google Tasks.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={syncConfig.taskListId || selectedTaskListId}
                    onChange={(e) => handleChangeSyncList(e.target.value)}
                    disabled={taskLists.length === 0}
                    className="bg-slate-950 border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                  >
                    {taskLists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => handleToggleAutoSync(!syncConfig.enabled)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                      syncConfig.enabled
                        ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border-emerald-400/40'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-white/10'
                    }`}
                  >
                    {syncConfig.enabled
                      ? isUz
                        ? 'Avto-sinxron: Yoqilgan'
                        : 'Автосинхр: Вкл'
                      : isUz
                        ? 'Avto-sinxronni yoqish'
                        : 'Включить автосинхр'}
                  </button>

                  <button
                    type="button"
                    onClick={() => requestSyncActiveOrders()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {isUz ? 'Tikuv/Qadoq zakazlarini sinxronlash' : 'Синхронизировать заказы'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left: Task Lists & Create Task */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-300">
                      {isUz ? 'Vazifalar ro‘yxatlari' : 'Списки задач'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowNewTaskListForm((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>{isUz ? 'Yangi ro‘yxat' : 'Новый список'}</span>
                    </button>
                  </div>

                  {showNewTaskListForm && (
                    <form onSubmit={requestCreateTaskList} className="flex gap-2">
                      <input
                        type="text"
                        value={newTaskListTitle}
                        onChange={(e) => setNewTaskListTitle(e.target.value)}
                        placeholder={isUz ? 'Ro‘yxat nomi...' : 'Название списка...'}
                        className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </form>
                  )}

                  <div className="space-y-1 max-h-56 overflow-y-auto">
                    {taskLists.map((list) => {
                      const active = list.id === selectedTaskListId;
                      return (
                        <button
                          key={list.id}
                          type="button"
                          onClick={() => {
                            setSelectedTaskListId(list.id);
                            void loadTasksForList(list.id);
                          }}
                          className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                            active
                              ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                              : 'bg-slate-950/60 text-slate-300 hover:bg-slate-800 border border-transparent'
                          }`}
                        >
                          <span className="truncate">{list.title}</span>
                        </button>
                      );
                    })}
                    {taskLists.length === 0 && !tasksLoading && (
                      <p className="text-xs text-slate-400 py-2">
                        {isUz ? 'Ro‘yxat topilmadi.' : 'Списки задач не найдены.'}
                      </p>
                    )}
                  </div>
                </div>

                {/* Add New Task Form */}
                <form
                  onSubmit={requestCreateTask}
                  className="bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md space-y-3"
                >
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-300">
                    {isUz ? 'Yangi vazifa qo‘shish' : 'Добавить задачу'}
                  </h3>

                  <input
                    type="text"
                    required
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder={isUz ? 'Vazifa sarlavhasi...' : 'Название задачи...'}
                    className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                  />

                  <textarea
                    rows={3}
                    value={newTaskNotes}
                    onChange={(e) => setNewTaskNotes(e.target.value)}
                    placeholder={isUz ? 'Izoh (ixtiyoriy)...' : 'Заметки (необязательно)...'}
                    className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400 resize-none"
                  />

                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="date"
                      value={newTaskDue}
                      onChange={(e) => setNewTaskDue(e.target.value)}
                      className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!selectedTaskListId || !newTaskTitle.trim()}
                    className="w-full py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{isUz ? 'Google Tasksga qo‘shish' : 'Добавить в Google Tasks'}</span>
                  </button>
                </form>
              </div>

              {/* Right: Tasks List */}
              <div className="lg:col-span-8 bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                  <div>
                    <h3 className="text-sm font-black text-white">
                      {taskLists.find((l) => l.id === selectedTaskListId)?.title ||
                        (isUz ? 'Vazifalar' : 'Задачи')}
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {filteredTasks.length} {isUz ? 'ta vazifa' : 'задач'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 bg-slate-950 border border-white/10 rounded-xl p-1">
                    {(['all', 'active', 'completed'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setTaskFilter(f)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                          taskFilter === f
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {f === 'all'
                          ? isUz
                            ? 'Barchasi'
                            : 'Все'
                          : f === 'active'
                            ? isUz
                              ? 'Faol'
                              : 'Активные'
                            : isUz
                              ? 'Bajarilgan'
                              : 'Выполненные'}
                      </button>
                    ))}
                  </div>
                </div>

                {tasksError && (
                  <div className="mt-3 bg-rose-950/70 border border-rose-500/40 text-rose-200 rounded-xl p-3 text-xs">
                    {tasksError}
                  </div>
                )}

                {tasksLoading ? (
                  <div className="flex-1 flex items-center justify-center py-12 text-xs text-slate-400 gap-2">
                    <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                    <span>{isUz ? 'Vazifalar yuklanmoqda...' : 'Загрузка задач...'}</span>
                  </div>
                ) : filteredTasks.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center py-12 text-center text-xs text-slate-400">
                    <CheckSquare className="w-8 h-8 text-slate-600 mb-2" />
                    <span>
                      {isUz
                        ? 'Tanlangan filtr bo‘yicha vazifalar yo‘q.'
                        : 'По выбранному фильтру задач нет.'}
                    </span>
                  </div>
                ) : (
                  <div className="mt-3 space-y-2 max-h-[540px] overflow-y-auto pr-1">
                    {filteredTasks.map((task) => {
                      const isDone = task.status === 'completed';
                      const isEditing = editingTaskId === task.id;

                      return (
                        <div
                          key={task.id}
                          className={`rounded-xl border p-3 transition-colors ${
                            isDone
                              ? 'bg-slate-950/40 border-white/5 opacity-80'
                              : 'bg-slate-950/80 border-white/10'
                          }`}
                        >
                          {isEditing ? (
                            <div className="space-y-2">
                              <input
                                type="text"
                                value={editingTaskTitle}
                                onChange={(e) => setEditingTaskTitle(e.target.value)}
                                className="w-full bg-slate-900 border border-cyan-500/40 rounded-lg px-2.5 py-1.5 text-xs text-white"
                              />
                              <textarea
                                rows={2}
                                value={editingTaskNotes}
                                onChange={(e) => setEditingTaskNotes(e.target.value)}
                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white resize-none"
                              />
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <input
                                  type="date"
                                  value={editingTaskDue}
                                  onChange={(e) => setEditingTaskDue(e.target.value)}
                                  className="bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1 text-xs text-white"
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingTaskId(null)}
                                    className="px-3 py-1 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
                                  >
                                    {isUz ? 'Bekor qilish' : 'Отмена'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => requestSaveEditedTask(task.id)}
                                    className="px-3 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                                  >
                                    <Save className="w-3.5 h-3.5" />
                                    <span>{isUz ? 'Saqlash' : 'Сохранить'}</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => requestToggleTask(task)}
                                  className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                                    isDone
                                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                                      : 'border-slate-500 hover:border-cyan-400 text-transparent'
                                  }`}
                                  title={
                                    isDone
                                      ? isUz
                                        ? 'Faol qilish'
                                        : 'Сделать активной'
                                      : isUz
                                        ? 'Bajarildi deb belgilash'
                                        : 'Отметить выполненной'
                                  }
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <div className="min-w-0">
                                  <p
                                    className={`text-xs font-bold ${
                                      isDone
                                        ? 'line-through text-slate-400'
                                        : 'text-slate-100'
                                    }`}
                                  >
                                    {task.title}
                                  </p>
                                  {task.notes && (
                                    <p className="text-[11px] text-slate-400 mt-1 whitespace-pre-wrap break-words">
                                      {task.notes}
                                    </p>
                                  )}
                                  {task.due && (
                                    <div className="inline-flex items-center gap-1 text-[10px] font-mono text-amber-300 mt-1.5">
                                      <Clock className="w-3 h-3" />
                                      <span>{task.due.slice(0, 10)}</span>
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingTaskId(task.id);
                                    setEditingTaskTitle(task.title);
                                    setEditingTaskNotes(task.notes || '');
                                    setEditingTaskDue(task.due ? task.due.slice(0, 10) : '');
                                  }}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800 cursor-pointer"
                                  title={isUz ? 'Tahrirlash' : 'Редактировать'}
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => requestDeleteTask(task)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                  title={isUz ? 'O‘chirish' : 'Удалить'}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              </div>
            </div>
          )}

          {/* ===================== */}
          {/* TAB 2: GOOGLE DOCS    */}
          {/* ===================== */}
          {activeService === 'docs' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left: Docs Browser */}
              <div className="lg:col-span-4 bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-300">
                    {isUz ? 'Google Docs hujjatlari' : 'Документы Google Docs'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setNewDocTitle('');
                      setNewDocBody('');
                      setShowNewDocModal(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold cursor-pointer"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                    <span>{isUz ? 'Yangi' : 'Создать'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleOpenFormalOrderReportBuilder}
                  className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-indigo-500/20 to-cyan-500/20 hover:from-indigo-500/30 hover:to-cyan-500/30 border border-cyan-400/35 text-cyan-100 text-[11px] font-bold cursor-pointer transition-colors text-left flex items-center gap-2"
                >
                  <ClipboardList className="w-4 h-4 text-cyan-300 shrink-0" />
                  <span>
                    {isUz
                      ? 'Buyurtmadan rasmiy hisobot (Google Doc)'
                      : 'Официальный отчёт по заказу (Google Doc)'}
                  </span>
                </button>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadDocsData(docsSearch);
                  }}
                  className="flex gap-1.5"
                >
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={docsSearch}
                      onChange={(e) => setDocsSearch(e.target.value)}
                      placeholder={isUz ? 'Hujjat qidirish...' : 'Поиск документов...'}
                      className="w-full bg-slate-950 border border-white/15 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-white/10 cursor-pointer"
                  >
                    {isUz ? 'Topish' : 'Найти'}
                  </button>
                </form>

                {docsError && (
                  <div className="bg-rose-950/70 border border-rose-500/40 text-rose-200 rounded-xl p-2.5 text-xs">
                    {docsError}
                  </div>
                )}

                <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-1">
                  {docsLoading ? (
                    <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                      <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                      <span>{isUz ? 'Yuklanmoqda...' : 'Загрузка...'}</span>
                    </div>
                  ) : docsList.length === 0 ? (
                    <p className="text-xs text-slate-400 py-8 text-center">
                      {isUz ? 'Google Docs hujjatlari topilmadi.' : 'Документы не найдены.'}
                    </p>
                  ) : (
                    docsList.map((doc) => {
                      const isSelected = selectedDocDetail?.documentId === doc.id;
                      return (
                        <div
                          key={doc.id}
                          className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 transition-colors ${
                            isSelected
                              ? 'bg-cyan-500/20 border-cyan-400/40'
                              : 'bg-slate-950/70 border-white/10 hover:bg-slate-800/80'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleOpenDoc(doc)}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="text-xs font-bold text-white truncate">
                              {doc.name}
                            </div>
                            {doc.modifiedTime && (
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                {new Date(doc.modifiedTime).toLocaleString()}
                              </div>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => requestTrashDoc(doc)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                            title={isUz ? 'Savatga o‘tkazish' : 'В корзину'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right: Selected Doc Viewer / Editor */}
              <div className="lg:col-span-8 bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md flex flex-col min-h-[520px]">
                {docContentLoading ? (
                  <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-400">
                    <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                    <span>{isUz ? 'Hujjat ochilmoqda...' : 'Открытие документа...'}</span>
                  </div>
                ) : !selectedDocDetail ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-400 py-12">
                    <FileText className="w-9 h-9 text-slate-600 mb-2" />
                    <span>
                      {isUz
                        ? 'Ko‘rish yoki tahrirlash uchun chapdan Google Docs hujjatini tanlang.'
                        : 'Выберите документ Google Docs слева для просмотра или редактирования.'}
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                      <div className="min-w-0">
                        <h3 className="text-sm font-black text-white truncate">
                          {selectedDocDetail.title}
                        </h3>
                        <span className="text-[10px] font-mono text-slate-400">
                          ID: {selectedDocDetail.documentId}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditingDoc((v) => !v);
                            setDocDraftText(docPlainText);
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer border ${
                            isEditingDoc
                              ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-white/10'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>
                            {isEditingDoc
                              ? isUz
                                ? 'Ko‘rish rejimi'
                                : 'Режим чтения'
                              : isUz
                                ? 'To‘liq tahrirlash'
                                : 'Редактировать'}
                          </span>
                        </button>
                        <a
                          href={
                            selectedDocMeta?.webViewLink ||
                            `https://docs.google.com/document/d/${selectedDocDetail.documentId}/edit`
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 text-xs font-bold flex items-center gap-1.5 border border-white/10"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Google Docs</span>
                        </a>
                      </div>
                    </div>

                    {isEditingDoc ? (
                      <div className="mt-3 flex-1 flex flex-col gap-3">
                        <textarea
                          value={docDraftText}
                          onChange={(e) => setDocDraftText(e.target.value)}
                          className="flex-1 min-h-[340px] w-full bg-slate-950 border border-cyan-500/40 rounded-xl p-3 text-xs font-mono text-slate-100 focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setIsEditingDoc(false)}
                            className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
                          >
                            {isUz ? 'Bekor qilish' : 'Отмена'}
                          </button>
                          <button
                            type="button"
                            onClick={requestOverwriteDocContent}
                            className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>{isUz ? 'O‘zgarishlarni saqlash' : 'Сохранить изменения'}</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="mt-3 flex-1 bg-slate-950/75 border border-white/10 rounded-xl p-4 overflow-y-auto max-h-[440px] space-y-3">
                          {selectedDocDetail.body?.content?.some((el: any) => Boolean(el.table)) ? (
                            selectedDocDetail.body.content.map((el: any, idx: number) => {
                              if (el.paragraph?.elements) {
                                const text = el.paragraph.elements
                                  .map((pe: any) => pe.textRun?.content || '')
                                  .join('')
                                  .trim();
                                if (!text) return null;
                                const style = el.paragraph?.paragraphStyle?.namedStyleType;
                                if (style === 'TITLE') {
                                  return (
                                    <h4
                                      key={`p-${idx}`}
                                      className="text-sm font-black text-white tracking-tight border-b border-white/10 pb-1.5"
                                    >
                                      {text}
                                    </h4>
                                  );
                                }
                                if (style === 'HEADING_1') {
                                  return (
                                    <h5
                                      key={`p-${idx}`}
                                      className="text-xs font-black text-cyan-300 pt-2"
                                    >
                                      {text}
                                    </h5>
                                  );
                                }
                                if (style === 'HEADING_2') {
                                  return (
                                    <h6
                                      key={`p-${idx}`}
                                      className="text-[11px] font-bold text-amber-300 pt-1"
                                    >
                                      {text}
                                    </h6>
                                  );
                                }
                                return (
                                  <p
                                    key={`p-${idx}`}
                                    className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed"
                                  >
                                    {text}
                                  </p>
                                );
                              }
                              if (el.table?.tableRows) {
                                return (
                                  <div
                                    key={`t-${idx}`}
                                    className="overflow-x-auto rounded-lg border border-white/10 bg-slate-900/80"
                                  >
                                    <table className="w-full text-[11px] text-left border-collapse">
                                      <tbody>
                                        {el.table.tableRows.map((row: any, rIdx: number) => (
                                          <tr
                                            key={`r-${rIdx}`}
                                            className={
                                              rIdx === 0
                                                ? 'bg-slate-800/80 text-cyan-200 font-bold border-b border-white/10'
                                                : 'border-b border-white/5 text-slate-200'
                                            }
                                          >
                                            {(row.tableCells || []).map((cell: any, cIdx: number) => {
                                              const cellText = (cell.content || [])
                                                .map((c: any) =>
                                                  (c.paragraph?.elements || [])
                                                    .map((pe: any) => pe.textRun?.content || '')
                                                    .join('')
                                                    .trim()
                                                )
                                                .filter(Boolean)
                                                .join(' ');
                                              return (
                                                <td
                                                  key={`c-${cIdx}`}
                                                  className="px-2.5 py-1.5 font-mono whitespace-nowrap"
                                                >
                                                  {cellText || '—'}
                                                </td>
                                              );
                                            })}
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                );
                              }
                              return null;
                            })
                          ) : docPlainText.trim() ? (
                            <pre className="text-xs text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">
                              {docPlainText}
                            </pre>
                          ) : (
                            <p className="text-xs text-slate-500 italic">
                              {isUz ? 'Hujjat bo‘sh.' : 'Документ пуст.'}
                            </p>
                          )}
                        </div>

                        <form onSubmit={requestAppendToDoc} className="mt-3 flex gap-2">
                          <input
                            type="text"
                            value={docAppendText}
                            onChange={(e) => setDocAppendText(e.target.value)}
                            placeholder={
                              isUz
                                ? 'Hujjat oxiriga yangi qator qo‘shish...'
                                : 'Добавить строку в конец документа...'
                            }
                            className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                          />
                          <button
                            type="submit"
                            disabled={!docAppendText.trim()}
                            className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{isUz ? 'Qo‘shish' : 'Добавить'}</span>
                          </button>
                        </form>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* ===================== */}
          {/* TAB 3: GOOGLE CHAT    */}
          {/* ===================== */}
          {activeService === 'chat' && (
            <div className="space-y-4">
              {/* Google Chat prerequisites / ERP Local fallback banner */}
              <div className="bg-amber-950/40 border border-amber-500/30 rounded-2xl p-3.5 text-xs text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-bold text-amber-300 flex flex-wrap items-center gap-2">
                    <span>
                      {chatTransport === 'erp_local'
                        ? isUz
                          ? 'ERP Ichki Team Chat rejimi faol'
                          : 'Активен внутренний командный чат ERP'
                        : isUz
                          ? 'Google Chat API talablari (Business/Enterprise hisob va Chat App sozlamasi)'
                          : 'Требования Google Chat API (аккаунт Workspace и настройка Chat App)'}
                    </span>
                    {chatTransport === 'erp_local' && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[10px] font-mono">
                        {isUz ? 'Barqaror' : 'Работает'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-amber-200/80">
                    {chatTransport === 'erp_local'
                      ? isUz
                        ? 'Shaxsiy @gmail.com hisoblari Google Chat API ni qo‘llab-quvvatlamagani uchun chat ERP serverida ishlamoqda (Google Sheets, Drive, Docs va Tasks esa Google orqali ishlayveradi).'
                        : 'Обычные аккаунты @gmail.com не поддерживают внешний Google Chat API, поэтому чат работает на сервере ERP (при этом Sheets, Drive, Docs и Tasks работают через Google).'
                      : isUz
                        ? 'Google Chat API faqat Google Workspace (Business/Enterprise) hisoblarida ishlaydi (@gmail.com uchun ERP ichki Team Chat avtomatik zaxira sifatida ishga tushadi).'
                        : 'Google Chat API работает только с корпоративными аккаунтами Google Workspace (для @gmail.com автоматически включается внутренний чат ERP).'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {chatTransport === 'erp_local' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setChatTransport('google');
                        void loadChatSpacesData('google');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 font-bold whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{isUz ? 'Google Chat API sinash' : 'Проверить Google Chat API'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setChatTransport('erp_local');
                        void loadChatSpacesData('erp_local');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 font-bold whitespace-nowrap cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{isUz ? 'ERP Ichki Chat' : 'Чат ERP'}</span>
                    </button>
                  )}
                  <a
                    href={CHAT_CONSOLE_CONFIG_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Cloud Console: Chat API</span>
                  </a>
                </div>
              </div>

              {chatError && chatTransport === 'google' && (
                <div className="bg-rose-950/75 border border-rose-500/40 rounded-2xl p-4 text-xs text-rose-100 space-y-2.5">
                  <div className="flex items-center gap-2 font-bold text-rose-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{chatError.message}</span>
                  </div>
                  {chatError.isPermissionDenied && (
                    <div className="text-[11px] text-rose-200/90 space-y-2 pl-6">
                      <p>
                        {isUz
                          ? 'Google Chat API ruxsatni rad etdi (403 Permission denied). Shaxsiy @gmail.com hisoblari Google Chat API ni qo‘llab-quvvatlamaydi, shuning uchun ERP Ichki Chat-ga o‘tishingiz mumkin.'
                          : 'Google Chat API отклонил доступ (403 Permission denied). Обычные @gmail.com аккаунты не поддерживают Google Chat API — вы можете переключиться на внутренний чат ERP.'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setChatTransport('erp_local');
                            void loadChatSpacesData('erp_local');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer"
                        >
                          {isUz ? 'ERP Ichki Chat-ga o‘tish' : 'Переключиться на чат ERP'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSignIn()}
                          disabled={isLoggingIn}
                          className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          {isUz ? 'Qayta kirish va ruxsat berish' : 'Повторить вход и выдать права'}
                        </button>
                        <a
                          href={CHAT_CONSOLE_CONFIG_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 underline font-bold text-cyan-300"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Cloud Console: Chat API</span>
                        </a>
                      </div>
                    </div>
                  )}
                  {chatError.isChatAppNotFound && (
                    <div className="text-[11px] text-rose-200/90 space-y-2 pl-6">
                      <p>
                        Google Chat app not found. To create a Chat app, you must turn on the Chat
                        API and configure the app in the Google Cloud console.
                      </p>
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setChatTransport('erp_local');
                            void loadChatSpacesData('erp_local');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer"
                        >
                          {isUz ? 'ERP Ichki Chat-ga o‘tish' : 'Переключиться на чат ERP'}
                        </button>
                        <a
                          href={CHAT_CONSOLE_CONFIG_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 underline font-bold text-cyan-300"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>{CHAT_CONSOLE_CONFIG_URL}</span>
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Left: Spaces */}
                <div className="lg:col-span-4 bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-300">
                      {isUz ? 'Chat xonalari (Spaces)' : 'Пространства (Spaces)'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowNewSpaceForm((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{isUz ? 'Yangi xona' : 'Создать'}</span>
                    </button>
                  </div>

                  {showNewSpaceForm && (
                    <form onSubmit={requestCreateChatSpace} className="flex gap-2">
                      <input
                        type="text"
                        value={newSpaceName}
                        onChange={(e) => setNewSpaceName(e.target.value)}
                        placeholder={isUz ? 'Xona nomi...' : 'Название...'}
                        className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </form>
                  )}

                  <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
                    {chatLoading ? (
                      <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                        <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                        <span>{isUz ? 'Yuklanmoqda...' : 'Загрузка...'}</span>
                      </div>
                    ) : chatSpaces.length === 0 ? (
                      <p className="text-xs text-slate-400 py-8 text-center">
                        {isUz ? 'Chat xonalari topilmadi.' : 'Пространства не найдены.'}
                      </p>
                    ) : (
                      chatSpaces.map((space) => {
                        const isSelected = selectedSpace?.name === space.name;
                        return (
                          <button
                            key={space.name}
                            type="button"
                            onClick={() => setSelectedSpace(space)}
                            className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-cyan-500/20 border-cyan-400/40 text-cyan-100'
                                : 'bg-slate-950/60 border-white/10 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            <div className="text-xs font-bold truncate">
                              {space.displayName || space.name}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                              {space.spaceType || space.type || 'SPACE'}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Right: Messages */}
                <div className="lg:col-span-8 bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md flex flex-col min-h-[460px]">
                  <div className="pb-3 border-b border-white/10 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {selectedSpace
                          ? selectedSpace.displayName || selectedSpace.name
                          : isUz
                            ? 'Xona tanlanmagan'
                            : 'Пространство не выбрано'}
                      </h3>
                    </div>
                    {selectedSpace && (
                      <button
                        type="button"
                        onClick={() => void loadMessagesForSpace(selectedSpace.name)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-2.5 py-3 max-h-[340px]">
                    {chatMessagesLoading ? (
                      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
                        <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                        <span>{isUz ? 'Xabarlar yuklanmoqda...' : 'Загрузка сообщений...'}</span>
                      </div>
                    ) : !selectedSpace ? (
                      <div className="py-12 text-center text-xs text-slate-400">
                        {isUz
                          ? 'Xabarlarni ko‘rish uchun chapdan xona tanlang.'
                          : 'Выберите пространство слева для просмотра сообщений.'}
                      </div>
                    ) : chatMessages.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-400">
                        {isUz ? 'Ushbu xonada hali xabarlar yo‘q.' : 'Сообщений пока нет.'}
                      </div>
                    ) : (
                      chatMessages.map((msg) => (
                        <div
                          key={msg.name}
                          className="bg-slate-950/75 border border-white/10 rounded-xl p-3 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-[11px]">
                              <span className="font-bold text-cyan-300">
                                {msg.sender?.displayName || msg.sender?.name || 'User'}
                              </span>
                              {msg.createTime && (
                                <span className="font-mono text-slate-500">
                                  {new Date(msg.createTime).toLocaleString()}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-100 mt-1 whitespace-pre-wrap break-words">
                              {msg.text || msg.formattedText || ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => requestDeleteChatMessage(msg)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                            title={isUz ? 'O‘chirish' : 'Удалить'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  <form onSubmit={requestSendChatMessage} className="pt-3 border-t border-white/10 flex gap-2">
                    <input
                      type="text"
                      disabled={!selectedSpace}
                      value={newMessageText}
                      onChange={(e) => setNewMessageText(e.target.value)}
                      placeholder={
                        selectedSpace
                          ? isUz
                            ? 'Xabar yozing...'
                            : 'Введите сообщение...'
                          : isUz
                            ? 'Avval xona tanlang'
                            : 'Сначала выберите пространство'
                      }
                      className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      disabled={!selectedSpace || !newMessageText.trim()}
                      className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{isUz ? 'Yuborish' : 'Отправить'}</span>
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Formal Order Production Report Builder Modal */}
      {showOrderReportModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={requestCreateFormalOrderDoc}
            className="bg-slate-900 border border-white/15 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-cyan-500/20 border border-cyan-400/30 text-cyan-300">
                  <ClipboardList className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">
                    {isUz
                      ? 'Buyurtma bo‘yicha rasmiy Google Doc hisoboti'
                      : 'Официальный производственный отчёт в Google Docs'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {isUz
                      ? 'Statuslar, ranglar kesimi va o‘lcham matritsalari bilan formatlangan hujjat'
                      : 'Форматированный документ со статусами, разбивкой по цветам и размерными матрицами'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderReportModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    {isUz ? 'Buyurtmani tanlang' : 'Выберите заказ'}
                  </label>
                  <select
                    value={selectedReportOrderKey}
                    onChange={(e) => {
                      setSelectedReportOrderKey(e.target.value);
                      setCustomReportTitle('');
                    }}
                    className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none focus:border-cyan-400"
                  >
                    {reportOrderChoices.map((choice) => (
                      <option key={choice.orderKey} value={choice.orderKey}>
                        {choice.orderNo}
                        {choice.brand ? ` • ${choice.brand}` : ''}
                        {choice.model ? ` • ${choice.model}` : ''} (
                        {choice.variantCount}{' '}
                        {isUz ? 'poz.' : 'поз.'}, {choice.qtyOrder}{' '}
                        {isUz ? 'dona' : 'шт'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    {isUz
                      ? 'Google Doc hujjat nomi (ixtiyoriy)'
                      : 'Название документа Google Docs (необязательно)'}
                  </label>
                  <input
                    type="text"
                    value={customReportTitle}
                    onChange={(e) => setCustomReportTitle(e.target.value)}
                    placeholder={
                      activeOrderReportModel?.documentTitle || 'Tex ERP Production Report'
                    }
                    className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                  />
                </div>
              </div>

              {activeOrderReportModel ? (
                <div className="space-y-4">
                  {/* Status & Totals Summary Cards */}
                  <div className="bg-slate-950/70 border border-white/10 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-black text-white">
                          {activeOrderReportModel.orderNo}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {activeOrderReportModel.brand} • {activeOrderReportModel.model}
                        </span>
                      </div>
                      <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-200 border border-cyan-500/30">
                        {activeOrderReportModel.statusLabel} •{' '}
                        {activeOrderReportModel.totals.completionPercent}%
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                      {[
                        {
                          label: isUz ? 'Zakaz' : 'Заказ',
                          val: activeOrderReportModel.totals.qtyOrder,
                          tone: 'text-blue-300',
                        },
                        {
                          label: isUz ? 'Kroy' : 'Крой',
                          val: activeOrderReportModel.totals.qtyCut,
                          tone: 'text-sky-300',
                        },
                        {
                          label: isUz ? 'Taqsimot' : 'Раздача',
                          val: activeOrderReportModel.totals.qtyDistribution,
                          tone: 'text-teal-300',
                        },
                        {
                          label: isUz ? 'Tikuv' : 'Пошив',
                          val: activeOrderReportModel.totals.qtySewing,
                          tone: 'text-emerald-300',
                        },
                        {
                          label: isUz ? 'Qadoq' : 'Упаковка',
                          val: activeOrderReportModel.totals.qtyPackaging,
                          tone: 'text-amber-300',
                        },
                        {
                          label: isUz ? 'Brak' : 'Брак',
                          val: activeOrderReportModel.totals.qtyDefect,
                          tone: 'text-rose-300',
                        },
                        {
                          label: isUz ? 'Otgruzka' : 'Отгрузка',
                          val: activeOrderReportModel.totals.qtyShipped,
                          tone: 'text-indigo-300',
                        },
                        {
                          label: isUz ? 'Qoldiq' : 'Остаток',
                          val: activeOrderReportModel.totals.qtyStock,
                          tone: 'text-slate-200',
                        },
                      ].map((metric) => (
                        <div
                          key={metric.label}
                          className="bg-slate-900/90 border border-white/10 rounded-lg px-2.5 py-2"
                        >
                          <div className="text-[10px] text-slate-400">
                            {metric.label}
                          </div>
                          <div
                            className={`text-xs font-black font-mono tabular-nums mt-0.5 ${metric.tone}`}
                          >
                            {metric.val.toLocaleString()}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Color / Variant Table Preview */}
                  <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-black uppercase tracking-wider text-slate-300">
                        {isUz
                          ? `Ranglar va pozitsiyalar (${activeOrderReportModel.variants.length})`
                          : `Цвета и позиции (${activeOrderReportModel.variants.length})`}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-slate-900 text-slate-300 border-b border-white/10">
                            <th className="text-left px-2 py-1.5">
                              {isUz ? 'Rang' : 'Цвет'}
                            </th>
                            <th className="text-left px-2 py-1.5">
                              {isUz ? 'Bo‘y' : 'Рост'}
                            </th>
                            <th className="text-right px-2 py-1.5">
                              {isUz ? 'Zakaz' : 'Заказ'}
                            </th>
                            <th className="text-right px-2 py-1.5">
                              {isUz ? 'Kroy' : 'Крой'}
                            </th>
                            <th className="text-right px-2 py-1.5">
                              {isUz ? 'Tikuv' : 'Пошив'}
                            </th>
                            <th className="text-right px-2 py-1.5">
                              {isUz ? 'Qadoq' : 'Упаковка'}
                            </th>
                            <th className="text-right px-2 py-1.5">
                              {isUz ? 'Brak' : 'Брак'}
                            </th>
                            <th className="text-right px-2 py-1.5">%</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeOrderReportModel.variants.map((v) => (
                            <tr
                              key={v.rowId}
                              className="border-b border-white/5 text-slate-200"
                            >
                              <td className="px-2 py-1.5 font-semibold">
                                {v.color}
                                {v.colorCode ? ` (${v.colorCode})` : ''}
                              </td>
                              <td className="px-2 py-1.5 font-mono text-slate-400">
                                {v.rost || '—'}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {v.qtyOrder.toLocaleString()}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {v.qtyCut.toLocaleString()}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {v.qtySewing.toLocaleString()}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {v.qtyPackaging.toLocaleString()}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono text-rose-300">
                                {v.qtyDefect.toLocaleString()}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono text-cyan-300 font-bold">
                                {v.percent}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Size Matrices Preview */}
                  <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3 space-y-3">
                    <div className="flex items-center gap-2">
                      <Layers className="w-3.5 h-3.5 text-amber-300" />
                      <span className="text-[11px] font-black uppercase tracking-wider text-slate-300">
                        {isUz
                          ? `O‘lcham matritsalari (${activeOrderReportModel.sizeMatrices.length})`
                          : `Размерные матрицы (${activeOrderReportModel.sizeMatrices.length})`}
                      </span>
                    </div>

                    {activeOrderReportModel.sizeMatrices.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        {isUz
                          ? 'Tanlangan buyurtma uchun o‘lchamlar jadvali hali to‘ldirilmagan — hisobot asosiy ko‘rsatkichlar bilan yaratiladi.'
                          : 'Размерные сетки для выбранного заказа ещё не заполнены — отчёт будет сформирован со сводкой и статусом.'}
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {activeOrderReportModel.sizeMatrices.map((mat) => (
                          <div
                            key={mat.rowId}
                            className="bg-slate-900/90 border border-white/10 rounded-lg p-2.5 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="font-bold text-amber-200">
                                {mat.title} ({mat.presetLabel})
                              </span>
                              <span className="font-mono text-rose-300">
                                {isUz ? 'Brak' : 'Брак'}: {mat.defect}
                              </span>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-[11px] border-collapse">
                                <thead>
                                  <tr className="bg-slate-950 text-cyan-200 border-b border-white/10">
                                    <th className="text-left px-2 py-1">
                                      {isUz ? 'Bosqich' : 'Этап'}
                                    </th>
                                    {mat.sizes.map((sz) => (
                                      <th
                                        key={sz}
                                        className="text-right px-2 py-1 font-mono"
                                      >
                                        {sz}
                                      </th>
                                    ))}
                                    <th className="text-right px-2 py-1 font-bold">
                                      {isUz ? 'Jami' : 'Итого'}
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {mat.stages.map((st) => (
                                    <tr
                                      key={st.key}
                                      className="border-b border-white/5 text-slate-200"
                                    >
                                      <td className="px-2 py-1 font-semibold whitespace-nowrap">
                                        {st.label}
                                      </td>
                                      {mat.sizes.map((sz) => (
                                        <td
                                          key={sz}
                                          className="px-2 py-1 text-right font-mono tabular-nums"
                                        >
                                          {st.bySize[sz] || 0}
                                        </td>
                                      ))}
                                      <td className="px-2 py-1 text-right font-mono font-bold text-cyan-300">
                                        {st.total.toLocaleString()}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  {isUz ? 'Buyurtma topilmadi.' : 'Заказ не найден.'}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-white/10 bg-slate-950/60">
              <button
                type="button"
                onClick={() => setShowOrderReportModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                {isUz ? 'Bekor qilish' : 'Отмена'}
              </button>
              <button
                type="submit"
                disabled={!activeOrderReportModel}
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <FilePlus className="w-3.5 h-3.5" />
                <span>
                  {isUz
                    ? 'Google Doc hisobotini yaratish'
                    : 'Создать Google Doc отчёт'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Google Doc Modal */}
      {showNewDocModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={requestCreateGoogleDoc}
            className="bg-slate-900 border border-white/15 rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-white">
                {isUz ? 'Yangi Google Docs hujjati' : 'Новый документ Google Docs'}
              </h3>
              <button
                type="button"
                onClick={() => setShowNewDocModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  {isUz ? 'Hujjat nomi' : 'Название документа'}
                </label>
                <input
                  type="text"
                  required
                  value={newDocTitle}
                  onChange={(e) => setNewDocTitle(e.target.value)}
                  placeholder={isUz ? 'Masalan: Kunlik reja' : 'Например: План производства'}
                  className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  {isUz ? 'Boshlang‘ich matn (ixtiyoriy)' : 'Начальный текст (необязательно)'}
                </label>
                <textarea
                  rows={7}
                  value={newDocBody}
                  onChange={(e) => setNewDocBody(e.target.value)}
                  placeholder={isUz ? 'Hujjat matnini kiriting...' : 'Введите текст документа...'}
                  className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400 resize-y font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewDocModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                {isUz ? 'Bekor qilish' : 'Отмена'}
              </button>
              <button
                type="submit"
                disabled={!newDocTitle.trim()}
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {isUz ? 'Davom etish' : 'Продолжить'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MANDATORY Confirmation Modal for all mutating/destructive Google Workspace actions */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-slate-900 border border-white/15 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-xl shrink-0 ${
                  pendingConfirm.variant === 'danger'
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                    : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-black text-white">{pendingConfirm.title}</h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  {pendingConfirm.description}
                </p>
              </div>
            </div>

            {pendingConfirm.previewText && (
              <div className="bg-slate-950 border border-white/10 rounded-xl p-3 text-[11px] font-mono text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
                {pendingConfirm.previewText}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isExecutingAction}
                onClick={() => setPendingConfirm(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isUz ? 'Bekor qilish' : 'Отмена'}
              </button>
              <button
                type="button"
                disabled={isExecutingAction}
                onClick={() => void handleConfirmExecute()}
                className={`px-4 py-2 rounded-xl text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  pendingConfirm.variant === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-cyan-600 hover:bg-cyan-500'
                }`}
              >
                {isExecutingAction && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>{pendingConfirm.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
