import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  FolderSearch,
  Link2,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Language } from '../locales';
import {
  WORKSPACE_AUTHORIZED_DOMAINS_URL,
  WORKSPACE_OAUTH_CONSENT_URL,
  WorkspaceAuthErrorInfo,
  formatWorkspaceAuthError,
  getPreferredWorkspaceEmail,
  getWorkspaceAccessToken,
  googleWorkspaceSignIn,
  initWorkspaceAuth,
} from '../lib/workspaceAuth';
import {
  AllStagesSyncReport,
  DriveSpreadsheetSummary,
  ErpProductionStageKey,
  PRODUCTION_STAGE_KEYS,
  SheetImportMode,
  StageSheetBinding,
  StageSheetBindingsMap,
  TEX_STAGE_BINDINGS_UPDATED_EVENT,
  autoMatchStageSpreadsheets,
  detectStageFromTabTitle,
  extractSpreadsheetId,
  getErpStageDefinition,
  getGoogleSheetWebUrl,
  getSpreadsheetMetadata,
  isCsvSourceUrl,
  listGoogleSpreadsheets,
  loadStageSheetBindings,
  saveStageSheetBindings,
  syncAllConfiguredStageSheets,
} from '../services/googleSheetsService';

interface GoogleSheetsStageImportProps {
  lang: Language;
  accessToken?: string | null;
  onAccessTokenObtained?: (token: string) => void;
  onShowNotice?: (type: 'success' | 'error', text: string) => void;
  onSyncCompleted?: (report: AllStagesSyncReport) => void;
  onOpenWorkspaceSheets?: () => void;
  saveTarget?: 'committed' | 'draft';
}

const STAGE_BADGE_COLORS: Record<ErpProductionStageKey, string> = {
  order: 'bg-blue-500/20 text-blue-200 border-blue-500/40',
  cutting: 'bg-violet-500/20 text-violet-200 border-violet-500/40',
  distribution: 'bg-sky-500/20 text-sky-200 border-sky-500/40',
  sewing: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40',
  packaging: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
  defect: 'bg-rose-500/20 text-rose-200 border-rose-500/40',
  shipped: 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40',
};

const STAGE_FIELD_HINTS_UZ: Record<ErpProductionStageKey, string> = {
  order: 'Buyurtma soni va o‘lchamlar (XS–3XL)',
  cutting: 'Bichuv (Kroy) soni va o‘lchamlari',
  distribution: 'Taqsimot (Razdacha) soni va o‘lchamlari',
  sewing: 'Tikuv (Poshiv) soni va o‘lchamlari',
  packaging: 'Qadoqlash (Upakovka) soni va o‘lchamlari',
  defect: 'Brak (OTK) miqdori',
  shipped: 'Otgruzka (Jo‘natilgan) miqdori',
};

const STAGE_FIELD_HINTS_RU: Record<ErpProductionStageKey, string> = {
  order: 'План заказа и размеры (XS–3XL)',
  cutting: 'Крой (раскрой) и размеры',
  distribution: 'Раздача (поток) и размеры',
  sewing: 'Пошив и размеры',
  packaging: 'Упаковка и размеры',
  defect: 'Количество брака (ОТК)',
  shipped: 'Отгрузка со склада',
};

export default function GoogleSheetsStageImport({
  lang,
  accessToken: externalAccessToken,
  onAccessTokenObtained,
  onShowNotice,
  onSyncCompleted,
  onOpenWorkspaceSheets,
  saveTarget = 'committed',
}: GoogleSheetsStageImportProps) {
  const isUz = lang === 'uz';

  const [internalToken, setInternalToken] = useState<string | null>(null);
  const effectiveToken = externalAccessToken || internalToken;
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<WorkspaceAuthErrorInfo | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const [bindings, setBindings] = useState<StageSheetBindingsMap>(() =>
    loadStageSheetBindings()
  );
  const [urlDrafts, setUrlDrafts] = useState<Partial<Record<ErpProductionStageKey, string>>>({});
  const [driveFiles, setDriveFiles] = useState<DriveSpreadsheetSummary[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [tabsBySpreadsheetId, setTabsBySpreadsheetId] = useState<Record<string, string[]>>({});
  const [importMode, setImportMode] = useState<SheetImportMode>('upsert');

  const [isAutoMatching, setIsAutoMatching] = useState(false);
  const [syncingStages, setSyncingStages] = useState<Record<string, boolean>>({});
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [lastReport, setLastReport] = useState<AllStagesSyncReport | null>(null);
  const [localBanner, setLocalBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const notify = useCallback(
    (type: 'success' | 'error', text: string) => {
      setLocalBanner({ type, text });
      onShowNotice?.(type, text);
    },
    [onShowNotice]
  );

  // Sync in-memory OAuth token if opened directly inside OrdersView
  useEffect(() => {
    let active = true;
    void getWorkspaceAccessToken().then((tok) => {
      if (active && tok) setInternalToken(tok);
    });
    const unsub = initWorkspaceAuth(
      (_user, tok) => {
        if (active) setInternalToken(tok);
      },
      () => {
        if (active) setInternalToken(null);
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    const reload = () => setBindings(loadStageSheetBindings());
    window.addEventListener(TEX_STAGE_BINDINGS_UPDATED_EVENT, reload);
    return () => window.removeEventListener(TEX_STAGE_BINDINGS_UPDATED_EVENT, reload);
  }, []);

  const fetchDriveSpreadsheets = useCallback(async () => {
    if (!effectiveToken) return;
    setDriveLoading(true);
    try {
      const list = await listGoogleSpreadsheets(effectiveToken);
      setDriveFiles(list);
    } catch (err: any) {
      if (err?.isUnauthorized) {
        setInternalToken(null);
      } else {
        notify(
          'error',
          err?.message ||
            (isUz
              ? 'Google Drive fayllarini yuklab bo‘lmadi.'
              : 'Не удалось загрузить таблицы Google Drive.')
        );
      }
    } finally {
      setDriveLoading(false);
    }
  }, [effectiveToken, isUz, notify]);

  useEffect(() => {
    if (effectiveToken) {
      void fetchDriveSpreadsheets();
    }
  }, [effectiveToken, fetchDriveSpreadsheets]);

  // Preload tab names for already bound spreadsheets
  useEffect(() => {
    if (!effectiveToken) return;
    const ids = Array.from(
      new Set(
        PRODUCTION_STAGE_KEYS.map((st) => bindings[st]?.spreadsheetId).filter(
          (id): id is string => Boolean(id && !tabsBySpreadsheetId[id])
        )
      )
    );
    if (ids.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const id of ids) {
        try {
          const meta = await getSpreadsheetMetadata(effectiveToken, id);
          if (cancelled) return;
          setTabsBySpreadsheetId((prev) => ({
            ...prev,
            [id]: meta.sheets.map((s) => s.properties.title),
          }));
        } catch {
          // ignore individual metadata preload failure
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bindings, effectiveToken, tabsBySpreadsheetId]);

  const handleGoogleSignIn = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    setCopiedDomain(false);
    const emailHint = getPreferredWorkspaceEmail();
    try {
      const res = await googleWorkspaceSignIn(emailHint, { scopeMode: 'core' });
      setInternalToken(res.accessToken);
      onAccessTokenObtained?.(res.accessToken);
    } catch (err: any) {
      const formatted = formatWorkspaceAuthError(err, emailHint, isUz ? 'uz' : 'ru');
      setAuthError(formatted);
      notify('error', formatted.message);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleCopyUnauthorizedDomain = async (host: string) => {
    try {
      await navigator.clipboard.writeText(host);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const updateStageBinding = (
    stage: ErpProductionStageKey,
    nextBinding: StageSheetBinding | null
  ) => {
    setBindings((prev) => {
      const updated: StageSheetBindingsMap = { ...prev };
      if (!nextBinding) {
        delete updated[stage];
      } else {
        updated[stage] = nextBinding;
      }
      saveStageSheetBindings(updated);
      return updated;
    });
  };

  const bindSpreadsheetByInput = async (
    stage: ErpProductionStageKey,
    rawInput: string
  ) => {
    const trimmed = rawInput.trim();
    if (!trimmed) return;

    if (isCsvSourceUrl(trimmed)) {
      updateStageBinding(stage, {
        stage,
        enabled: true,
        sourceType: 'csv',
        csvUrl: trimmed,
        spreadsheetTitle: 'Published CSV Sheet',
        sheetTitle: 'CSV',
      });
      setUrlDrafts((prev) => ({ ...prev, [stage]: '' }));
      notify(
        'success',
        isUz
          ? `${getErpStageDefinition(stage).labelUz} uchun CSV havolasi ulandi.`
          : `CSV-ссылка привязана к этапу «${getErpStageDefinition(stage).labelRu}».`
      );
      return;
    }

    const spreadsheetId = extractSpreadsheetId(trimmed);
    if (!spreadsheetId) {
      notify(
        'error',
        isUz
          ? 'Google Sheet havolasi yoki ID noto‘g‘ri.'
          : 'Неверная ссылка или ID Google Sheet.'
      );
      return;
    }

    if (!effectiveToken) {
      notify(
        'error',
        isUz
          ? 'Shaxsiy Google Sheet faylini ulash uchun Google hisobiga kiring (yoki CSV havolasini joylang).'
          : 'Войдите через Google для подключения таблицы (или вставьте публичную CSV-ссылку).'
      );
      return;
    }

    setSyncingStages((prev) => ({ ...prev, [stage]: true }));
    try {
      const meta = await getSpreadsheetMetadata(effectiveToken, spreadsheetId);
      const tabTitles = meta.sheets.map((s) => s.properties.title);
      setTabsBySpreadsheetId((prev) => ({ ...prev, [meta.spreadsheetId]: tabTitles }));
      const matchingTab =
        meta.sheets.find((s) => detectStageFromTabTitle(s.properties.title) === stage) ||
        meta.sheets[0];

      updateStageBinding(stage, {
        stage,
        enabled: true,
        sourceType: 'sheet',
        spreadsheetId: meta.spreadsheetId,
        spreadsheetTitle: meta.properties.title,
        sheetTitle: matchingTab?.properties?.title || '',
      });
      setUrlDrafts((prev) => ({ ...prev, [stage]: '' }));
      notify(
        'success',
        isUz
          ? `«${meta.properties.title}» → ${getErpStageDefinition(stage).labelUz} bosqichiga ulandi.`
          : `«${meta.properties.title}» привязана к этапу «${getErpStageDefinition(stage).labelRu}».`
      );
    } catch (err: any) {
      notify(
        'error',
        err?.message ||
          (isUz
            ? 'Jadvalni ulashda xatolik yuz berdi.'
            : 'Ошибка при подключении таблицы.')
      );
    } finally {
      setSyncingStages((prev) => ({ ...prev, [stage]: false }));
    }
  };

  const handleAutoMatchAllStages = async () => {
    if (!effectiveToken) {
      notify(
        'error',
        isUz
          ? 'Avtomatik qidirish uchun Google hisobiga kiring.'
          : 'Войдите в аккаунт Google для автопоиска файлов.'
      );
      return;
    }
    setIsAutoMatching(true);
    try {
      const matched = await autoMatchStageSpreadsheets(effectiveToken, bindings);
      setBindings(matched);
      const count = PRODUCTION_STAGE_KEYS.filter(
        (st) => matched[st]?.spreadsheetId || matched[st]?.csvUrl
      ).length;
      if (count > 0) {
        notify(
          'success',
          isUz
            ? `${count} ta bosqich uchun Google Sheets fayllari avtomatik topilib ulandi.`
            : `Найдены и привязаны таблицы Google Sheets для ${count} этап(ов).`
        );
      } else {
        notify(
          'error',
          isUz
            ? 'Google Drive da bosqich nomlariga mos jadval topilmadi. Pastdan har bir bosqichga faylni qo‘lda tanlang.'
            : 'В Google Drive не найдены таблицы с подходящими названиями этапов. Выберите файлы вручную ниже.'
        );
      }
    } catch (err: any) {
      if (err?.isUnauthorized) {
        setInternalToken(null);
      }
      notify(
        'error',
        err?.message ||
          (isUz ? 'Avtomatik ulashda xatolik.' : 'Ошибка автопоиска таблиц.')
      );
    } finally {
      setIsAutoMatching(false);
    }
  };

  const activeBoundStages = useMemo(
    () =>
      PRODUCTION_STAGE_KEYS.filter((st) => {
        const b = bindings[st];
        return Boolean(b && b.enabled && (b.spreadsheetId || b.csvUrl));
      }),
    [bindings]
  );

  const handleSyncStages = async (onlyStages?: ErpProductionStageKey[]) => {
    const targets = onlyStages || activeBoundStages;
    if (targets.length === 0) {
      notify(
        'error',
        isUz
          ? 'Avval kamida bitta bosqichga Google Sheets faylini yoki CSV havolasini ulang.'
          : 'Сначала привяжите Google Sheet или CSV-ссылку хотя бы к одному этапу.'
      );
      return;
    }

    if (onlyStages && onlyStages.length === 1) {
      setSyncingStages((prev) => ({ ...prev, [onlyStages[0]]: true }));
    } else {
      setIsSyncingAll(true);
    }

    try {
      const report = await syncAllConfiguredStageSheets({
        accessToken: effectiveToken,
        bindings,
        mode: importMode,
        lang,
        onlyStages,
        saveTarget,
      });
      setLastReport(report);
      setBindings(loadStageSheetBindings());
      onSyncCompleted?.(report);

      const errorItems = report.results.filter((r) => r.status === 'error');
      if (report.hasChanges) {
        notify(
          'success',
          saveTarget === 'draft'
            ? isUz
              ? `Yuklab olindi (+${report.totalCreated} yangi, ~${report.totalUpdated} yangilandi). Bazaga yozish uchun «Saqlash» tugmasini bosing!`
              : `Загружено в черновик (+${report.totalCreated} новых, ~${report.totalUpdated} обновлено). Нажмите «Сохранить» для записи в базу!`
            : isUz
              ? `Sinxronizatsiya yakunlandi: ${report.results.length} ta bosqich tekshirildi, +${report.totalCreated} yangi va ${report.totalUpdated} ta buyurtma yangilandi (jami ${report.totalRowsAfter} qator).`
              : `Синхронизация завершена: проверено этапов ${report.results.length}, +${report.totalCreated} новых и ${report.totalUpdated} обновлено (всего строк: ${report.totalRowsAfter}).`
        );
      } else if (errorItems.length > 0) {
        notify(
          'error',
          isUz
            ? `Ba’zi bosqichlarda xatolik: ${errorItems[0].error}`
            : `Ошибка на этапе: ${errorItems[0].error}`
        );
      } else {
        notify(
          'success',
          isUz
            ? `${report.results.length} ta bosqich tekshirildi — barcha buyurtmalar dolzarb.`
            : `Проверено этапов: ${report.results.length} — все заказы актуальны.`
        );
      }
    } catch (err: any) {
      if (err?.isUnauthorized) {
        setInternalToken(null);
      }
      notify(
        'error',
        err?.message ||
          (isUz
            ? 'Bosqichlarni sinxronlashda xatolik yuz berdi.'
            : 'Ошибка при синхронизации этапов.')
      );
    } finally {
      if (onlyStages && onlyStages.length === 1) {
        setSyncingStages((prev) => ({ ...prev, [onlyStages[0]]: false }));
      } else {
        setIsSyncingAll(false);
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar: Auth + Auto Match + Sync All */}
      <div className="bg-slate-900/90 border border-emerald-500/30 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="text-xs sm:text-sm font-black text-white">
                {isUz
                  ? 'Google Sheets Import — Har bir bosqich uchun avtomatik sinxronizatsiya'
                  : 'Google Sheets Import — Автосинхронизация по каждому этапу'}
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
                {activeBoundStages.length} / {PRODUCTION_STAGE_KEYS.length}{' '}
                {isUz ? 'bosqich ulangan' : 'этапов подключено'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {isUz
                ? 'Har bir ishlab chiqarish bosqichi uchun Google Sheets fayli (yoki varag‘i) ni ulang. Tizim Zakaz№, Model va Rang bo‘yicha buyurtmalarni topib, tegishli bosqichni avtomatik yangilaydi.'
                : 'Подключите файлы (или листы) Google Sheets для каждого этапа. Система автоматически сопоставит Заказ№, Модель и Цвет и обновит нужные этапы заказов в ERP.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!effectiveToken ? (
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={isLoggingIn}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <span>
                  {isLoggingIn
                    ? isUz
                      ? 'Kirilmoqda...'
                      : 'Вход...'
                    : 'Sign in with Google'}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void fetchDriveSpreadsheets()}
                  disabled={driveLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-bold text-slate-200 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${driveLoading ? 'animate-spin' : ''}`} />
                  <span>{isUz ? 'Drive fayllari' : 'Файлы Drive'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleAutoMatchAllStages()}
                  disabled={isAutoMatching}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-xs font-bold text-cyan-200 cursor-pointer disabled:opacity-50"
                >
                  {isAutoMatching ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderSearch className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isUz ? 'Fayllarni avtomatik ulash' : 'Автоподбор файлов'}
                  </span>
                </button>
              </>
            )}

            <select
              value={importMode}
              onChange={(e) => setImportMode(e.target.value as SheetImportMode)}
              className="bg-slate-950 border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
            >
              <option value="upsert">
                {isUz
                  ? 'Birlashtirish (yangilash + qo‘shish)'
                  : 'Объединить (обновить + добавить)'}
              </option>
              <option value="append_new">
                {isUz ? 'Faqat yangi zakazlarni qo‘shish' : 'Добавить только новые'}
              </option>
            </select>

            <button
              type="button"
              onClick={() => void handleSyncStages()}
              disabled={isSyncingAll || activeBoundStages.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black cursor-pointer shadow-lg shadow-emerald-950/50"
            >
              {isSyncingAll ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ArrowDownToLine className="w-3.5 h-3.5" />
              )}
              <span>
                {isSyncingAll
                  ? isUz
                    ? 'Sinxronlanmoqda...'
                    : 'Синхронизация...'
                  : isUz
                    ? `Barchasini sinxronlash (${activeBoundStages.length})`
                    : `Синхронизировать все (${activeBoundStages.length})`}
              </span>
            </button>
          </div>
        </div>

        {authError && (
          <div className="bg-rose-950/70 border border-rose-500/40 text-rose-200 rounded-xl px-3 py-2.5 text-[11px] space-y-2">
            <p className="leading-relaxed">{authError.message}</p>
            {authError.isUnauthorizedDomain && authError.unauthorizedHost && (
              <div className="bg-slate-950/80 border border-rose-500/30 rounded-lg p-2 flex items-center justify-between gap-2 max-w-md">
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
            <div className="flex flex-wrap items-center gap-3">
              {authError.isUnauthorizedDomain && (
                <a
                  href={WORKSPACE_AUTHORIZED_DOMAINS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-300 underline font-bold"
                >
                  <span>Firebase → Authorized Domains</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {authError.needsTestUserHint && (
                <a
                  href={WORKSPACE_OAUTH_CONSENT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-cyan-300 underline font-bold"
                >
                  <span>Cloud Console → Test Users</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {authError.isIpLoopback && typeof window !== 'undefined' && (
                <a
                  href={window.location.href.replace('127.0.0.1', 'localhost')}
                  className="inline-flex items-center gap-1 text-amber-300 underline font-bold"
                >
                  <span>{isUz ? 'localhost da ochish' : 'Открыть на localhost'}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        )}

        {localBanner && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-semibold flex items-center gap-2 border ${
              localBanner.type === 'success'
                ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-950/70 border-rose-500/40 text-rose-200'
            }`}
          >
            {localBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{localBanner.text}</span>
          </div>
        )}
      </div>

      {/* 7 Stage Cards */}
      <div className="space-y-2.5">
        {PRODUCTION_STAGE_KEYS.map((stageKey) => {
          const def = getErpStageDefinition(stageKey);
          const binding = bindings[stageKey];
          const isBound = Boolean(binding && (binding.spreadsheetId || binding.csvUrl));
          const isEnabled = binding?.enabled !== false;
          const isStageSyncing = Boolean(syncingStages[stageKey]) || isSyncingAll;
          const tabOptions =
            binding?.spreadsheetId && tabsBySpreadsheetId[binding.spreadsheetId]
              ? tabsBySpreadsheetId[binding.spreadsheetId]
              : binding?.sheetTitle
                ? [binding.sheetTitle]
                : [];
          const draftUrl = urlDrafts[stageKey] || '';

          return (
            <div
              key={stageKey}
              className={`bg-slate-900/80 border rounded-2xl p-3.5 transition-all space-y-2.5 ${
                isBound && isEnabled
                  ? 'border-emerald-500/35'
                  : 'border-white/10 opacity-90'
              }`}
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                {/* Stage Info & Enable Checkbox */}
                <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={Boolean(isBound && isEnabled)}
                    disabled={!isBound}
                    onChange={(e) => {
                      if (!binding) return;
                      updateStageBinding(stageKey, {
                        ...binding,
                        enabled: e.target.checked,
                      });
                    }}
                    className="w-4 h-4 accent-emerald-500 cursor-pointer shrink-0 mt-0.5 sm:mt-0"
                  />
                  <span
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-black shrink-0 ${STAGE_BADGE_COLORS[stageKey]}`}
                  >
                    {isUz ? def.labelUz : def.labelRu}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-300 font-semibold truncate">
                      {isUz ? STAGE_FIELD_HINTS_UZ[stageKey] : STAGE_FIELD_HINTS_RU[stageKey]}
                    </div>
                    {binding?.lastSyncedAt && (
                      <div className="text-[10px] font-mono text-emerald-300/85">
                        {isUz ? 'Oxirgi sinxron:' : 'Последняя:'}{' '}
                        {new Date(binding.lastSyncedAt).toLocaleString([], {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        {binding.lastSummary ? `• ${binding.lastSummary}` : ''}
                      </div>
                    )}
                  </div>
                </div>

                {/* Controls: Drive Picker, Tab Picker, URL Bind, Single Sync */}
                <div className="flex flex-wrap items-center gap-2">
                  {effectiveToken && (
                    <select
                      value={binding?.sourceType === 'sheet' ? binding.spreadsheetId || '' : ''}
                      onChange={(e) => {
                        const chosenId = e.target.value;
                        if (chosenId) {
                          void bindSpreadsheetByInput(stageKey, chosenId);
                        }
                      }}
                      className="max-w-[220px] bg-slate-950 border border-white/15 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                    >
                      <option value="">
                        {isUz ? '— Drive dan jadval tanlang —' : '— Выбрать из Drive —'}
                      </option>
                      {driveFiles.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {binding?.sourceType === 'sheet' && tabOptions.length > 0 && (
                    <select
                      value={binding.sheetTitle || tabOptions[0]}
                      onChange={(e) => {
                        updateStageBinding(stageKey, {
                          ...binding,
                          sheetTitle: e.target.value,
                        });
                      }}
                      className="max-w-[160px] bg-slate-950 border border-cyan-500/35 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-cyan-200 focus:outline-none"
                      title={isUz ? 'Jadval varag‘i' : 'Лист таблицы'}
                    >
                      {tabOptions.map((tb) => (
                        <option key={tb} value={tb}>
                          {tb}
                        </option>
                      ))}
                    </select>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void bindSpreadsheetByInput(stageKey, draftUrl);
                    }}
                    className="flex items-center gap-1"
                  >
                    <div className="relative">
                      <Link2 className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={draftUrl}
                        onChange={(e) =>
                          setUrlDrafts((prev) => ({ ...prev, [stageKey]: e.target.value }))
                        }
                        placeholder={
                          isBound
                            ? binding?.spreadsheetTitle || 'Sheet / CSV'
                            : isUz
                              ? 'Sheet havola / CSV...'
                              : 'Ссылка Sheet / CSV...'
                        }
                        className="w-44 sm:w-52 bg-slate-950 border border-white/15 rounded-xl pl-7 pr-2.5 py-1.5 text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                    {draftUrl.trim() && (
                      <button
                        type="submit"
                        className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-white cursor-pointer"
                      >
                        {isUz ? 'Ulash' : 'Привяз.'}
                      </button>
                    )}
                  </form>

                  {binding?.spreadsheetId && binding.sourceType === 'sheet' && (
                    <a
                      href={getGoogleSheetWebUrl(binding.spreadsheetId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300"
                      title={isUz ? 'Google Sheets da ochish' : 'Открыть в Google Sheets'}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}

                  {isBound && (
                    <>
                      <button
                        type="button"
                        disabled={isStageSyncing}
                        onClick={() => void handleSyncStages([stageKey])}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600/80 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${isStageSyncing ? 'animate-spin' : ''}`}
                        />
                        <span>{isUz ? 'O‘qish' : 'Импорт'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => updateStageBinding(stageKey, null)}
                        className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                        title={isUz ? 'Bog‘lanishni uzish' : 'Отвязать'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Detailed Per-Stage Sync Report */}
      {lastReport && lastReport.results.length > 0 && (
        <div className="bg-slate-950/85 border border-emerald-500/30 rounded-2xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-black text-white">
              <Sparkles className="w-4 h-4 text-emerald-400" />
              <span>
                {isUz
                  ? 'Bosqichlar sinxronizatsiyasi natijasi'
                  : 'Отчёт синхронизации по этапам'}
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              {new Date(lastReport.syncedAt).toLocaleTimeString()}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {lastReport.results.map((item) => {
              const def = getErpStageDefinition(item.stage);
              return (
                <div
                  key={item.stage}
                  className="bg-slate-900/90 border border-white/10 rounded-xl px-3 py-2 text-[11px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-white">
                      {isUz ? def.labelUz : def.labelRu}
                    </span>
                    {item.status === 'error' ? (
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold">
                        {isUz ? 'Xato' : 'Ошибка'}
                      </span>
                    ) : item.status === 'synced' ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                        +{item.createdCount} / ~{item.updatedCount}
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-bold">
                        {isUz ? 'Dolzarb' : 'Актуально'}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {item.sourceTitle}
                    {item.tabTitle ? ` → ${item.tabTitle}` : ''}
                  </div>
                  {item.syncedOrderNos.length > 0 && (
                    <div className="text-[10px] font-mono text-cyan-300/90 truncate">
                      {isUz ? 'Zakazlar:' : 'Заказы:'} {item.syncedOrderNos.slice(0, 8).join(', ')}
                      {item.syncedOrderNos.length > 8
                        ? ` (+${item.syncedOrderNos.length - 8})`
                        : ''}
                    </div>
                  )}
                  {item.error && (
                    <div className="text-[10px] text-rose-300">{item.error}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {onOpenWorkspaceSheets && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onOpenWorkspaceSheets}
            className="text-[11px] font-bold text-cyan-300 hover:text-cyan-200 underline cursor-pointer"
          >
            {isUz
              ? 'Yangi shablon yaratish yoki Google Sheets jadvallarini boshqarish →'
              : 'Создать новый шаблон или управлять таблицами Google Sheets →'}
          </button>
        </div>
      )}
    </div>
  );
}
