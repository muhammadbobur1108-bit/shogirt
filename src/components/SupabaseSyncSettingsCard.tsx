import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cloud,
  CloudOff,
  Copy,
  Database,
  Download,
  HardDrive,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Language } from '../locales';
import { useBackgroundSync } from '../hooks/useBackgroundSync';
import { getAuthHeaders, getStoredAuthToken } from '../lib/authClient';
import {
  ERP_DATA_RESTORED_EVENT,
  ErpSyncSnapshot,
} from '../lib/offlineSyncQueue';
import { SnapshotOverwriteRisk } from '../lib/dataProtection';
import {
  BrowserOriginQuotaMeasurement,
  LocalStorageMeasurement,
  StorageCategoryKey,
  calculateUsagePercent,
  formatBytes,
  measureBrowserStorageQuota,
  measureLocalStorageStats,
} from '../lib/storageStats';

interface SupabaseSyncSettingsCardProps {
  lang: Language;
  onShowToast?: (msg: string) => void;
}

interface ServerStorageReport {
  configured: boolean;
  mode: 'supabase' | 'local_server_mirror' | 'supabase_schema_pending';
  supabaseTableMissing: boolean;
  supabaseRpcAvailable: boolean;
  planLimitMb: number;
  cloud: {
    totalDbBytes: number;
    erpTablesBytes: number;
    exactPostgresBytes: number | null;
    snapshotsBytes: number;
    snapshotsPayloadBytes: number;
    snapshotsCount: number;
    queueBytes: number;
    queuePayloadBytes: number;
    queueCount: number;
    updatedAt: string | null;
    updatedBy: string | null;
  };
  mirror: {
    bytes: number;
    snapshotBytes: number;
    updatedAt: string | null;
    updatedBy: string | null;
    syncedQueueTotal: number;
  };
  checkedAt: string;
}

const SUPABASE_SYNC_SQL = `CREATE TABLE IF NOT EXISTS public.erp_sync_snapshots (
  id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  app_version TEXT DEFAULT '1.2.0'
);

CREATE TABLE IF NOT EXISTS public.erp_sync_queue (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT,
  payload JSONB,
  synced_by TEXT,
  created_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ixtiyoriy: Supabase bazasining aniq hajmini (MB) ko'rsatish uchun funksiya
CREATE OR REPLACE FUNCTION public.get_erp_storage_stats()
RETURNS TABLE (
  db_size_bytes BIGINT,
  snapshots_bytes BIGINT,
  queue_bytes BIGINT
)
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT
    pg_database_size(current_database()) AS db_size_bytes,
    COALESCE(pg_total_relation_size('public.erp_sync_snapshots'::regclass), 0) AS snapshots_bytes,
    COALESCE(pg_total_relation_size('public.erp_sync_queue'::regclass), 0) AS queue_bytes;
$$;`;

function getMeterTone(percent: number): {
  barClass: string;
  textClass: string;
} {
  if (percent >= 90) {
    return { barClass: 'bg-rose-500', textClass: 'text-rose-300' };
  }
  if (percent >= 70) {
    return { barClass: 'bg-amber-400', textClass: 'text-amber-300' };
  }
  return { barClass: 'bg-emerald-400', textClass: 'text-emerald-300' };
}

export default function SupabaseSyncSettingsCard({
  lang,
  onShowToast,
}: SupabaseSyncSettingsCardProps) {
  const isRu = lang === 'ru';
  const t = useCallback((uz: string, ru: string) => (isRu ? ru : uz), [isRu]);

  const [showSql, setShowSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [pendingPullConfirm, setPendingPullConfirm] = useState<{
    incomingSnapshot: Partial<ErpSyncSnapshot>;
    riskSummary: SnapshotOverwriteRisk;
    updatedAt?: string | null;
  } | null>(null);

  const [storageLoading, setStorageLoading] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [serverStorage, setServerStorage] = useState<ServerStorageReport | null>(null);
  const [selectedPlanMb, setSelectedPlanMb] = useState<number>(500);
  const [localStorageStats, setLocalStorageStats] = useState<LocalStorageMeasurement>(() =>
    measureLocalStorageStats()
  );
  const [originQuota, setOriginQuota] = useState<BrowserOriginQuotaMeasurement>({
    supported: false,
    usageBytes: 0,
    quotaBytes: 0,
    percentUsed: 0,
    indexedDbBytes: null,
  });

  const refreshStorageStats = useCallback(async () => {
    setLocalStorageStats(measureLocalStorageStats());
    const originPromise = measureBrowserStorageQuota();

    setStorageLoading(true);
    setStorageError(null);
    try {
      const token = getStoredAuthToken();
      if (token && (typeof navigator === 'undefined' || navigator.onLine)) {
        const res = await fetch('/api/supabase/storage', {
          method: 'GET',
          credentials: 'include',
          headers: getAuthHeaders(),
        });
        const data = await res.json();
        if (res.ok && data?.success) {
          const report = data as ServerStorageReport;
          setServerStorage(report);
          if (report.planLimitMb && report.planLimitMb !== 500) {
            setSelectedPlanMb(report.planLimitMb);
          }
        } else if (data?.error) {
          setStorageError(String(data.error));
        }
      }
    } catch (err) {
      setStorageError(err instanceof Error ? err.message : String(err));
    } finally {
      const originStats = await originPromise;
      setOriginQuota(originStats);
      setStorageLoading(false);
    }
  }, []);

  const {
    isOnline,
    pendingItems,
    pendingCount,
    isSyncing,
    lastSyncedAt,
    lastSyncMode,
    supabaseConfigured,
    supabaseTableMissing,
    bgSyncSupported,
    bgSyncRegistered,
    lastError,
    triggerSync,
    pullFromSupabase,
    applyPulledSnapshot,
    clearQueue,
  } = useBackgroundSync({
    onSynced(res) {
      onShowToast?.(
        res.message ||
          t(
            'Supabase bilan sinxronizatsiya yakunlandi!',
            'Синхронизация с Supabase завершена!'
          )
      );
      void refreshStorageStats();
    },
    onSyncError(err) {
      onShowToast?.(err);
    },
  });

  useEffect(() => {
    void refreshStorageStats();
    const onDataChanged = () => {
      setLocalStorageStats(measureLocalStorageStats());
      void measureBrowserStorageQuota().then(setOriginQuota);
    };
    window.addEventListener('tex-erp-orders-updated', onDataChanged);
    window.addEventListener(ERP_DATA_RESTORED_EVENT, onDataChanged);
    return () => {
      window.removeEventListener('tex-erp-orders-updated', onDataChanged);
      window.removeEventListener(ERP_DATA_RESTORED_EVENT, onDataChanged);
    };
  }, [refreshStorageStats]);

  const handleSyncNow = async () => {
    const res = await triggerSync();
    if (res.status === 'queued_offline') {
      onShowToast?.(res.message);
    }
    void refreshStorageStats();
  };

  const handlePull = async () => {
    setPulling(true);
    try {
      const res = await pullFromSupabase();
      if (res.success && res.needsConfirmation && res.incomingSnapshot && res.riskSummary) {
        setPendingPullConfirm({
          incomingSnapshot: res.incomingSnapshot,
          riskSummary: res.riskSummary,
          updatedAt: res.updatedAt,
        });
        return;
      }
      if (res.success && res.hasData) {
        onShowToast?.(
          t(
            "Ma'lumotlar xavfsiz birlashtirilib yuklandi!",
            'Данные безопасно объединены и загружены!'
          )
        );
        void refreshStorageStats();
      } else if (res.success) {
        onShowToast?.(
          t(
            'Serverda hali saqlangan snapshot mavjud emas.',
            'На сервере пока нет сохранённого снимка.'
          )
        );
      } else {
        onShowToast?.(res.error || 'Error');
      }
    } finally {
      setPulling(false);
    }
  };

  const handleConfirmPullMode = async (mode: 'merge' | 'replace') => {
    if (!pendingPullConfirm) return;
    setPulling(true);
    try {
      await applyPulledSnapshot(pendingPullConfirm.incomingSnapshot, mode);
      setPendingPullConfirm(null);
      onShowToast?.(
        mode === 'merge'
          ? t(
              "Oldingi ma'lumotlaringiz saqlangan holda bulutdagi yozuvlar qo'shildi!",
              'Ваши прежние данные сохранены, записи из облака добавлены!'
            )
          : t(
              'Joriy holat avto-zaxiraga olindi va bulut nusxasi tiklandi!',
              'Текущее состояние сохранено в авто-бэкап, снимок из облака восстановлен!'
            )
      );
      void refreshStorageStats();
    } finally {
      setPulling(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SYNC_SQL);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const categoryLabels: Record<StorageCategoryKey, string> = {
    orders: t('Zakazlar va jadvallar', 'Заказы и таблицы'),
    images: t('Model rasmlari (Base64)', 'Фото моделей (Base64)'),
    warehouseAndWaybills: t('Nakladnoy, ombor va birka', 'Накладные, склад и бирки'),
    usersAndSystem: t('Foydalanuvchilar va tizim', 'Пользователи и система'),
    other: t('Boshqa yozuvlar', 'Прочие записи'),
  };

  const quotaBytes = selectedPlanMb * 1024 * 1024;
  const effectiveCloudBytes = serverStorage?.configured
    ? serverStorage.cloud.totalDbBytes
    : serverStorage?.mirror.bytes || 0;
  const cloudPercent = calculateUsagePercent(effectiveCloudBytes, quotaBytes);
  const cloudTone = getMeterTone(cloudPercent);
  const localTone = getMeterTone(localStorageStats.percentUsed);
  const remainingCloudBytes = Math.max(0, quotaBytes - effectiveCloudBytes);

  return (
    <div className="bg-[#111827] border border-slate-800 p-5 rounded-2xl shadow-xl space-y-4 md:col-span-2 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400">
            {isOnline ? (
              <Cloud className="w-5 h-5" />
            ) : (
              <CloudOff className="w-5 h-5 text-amber-400" />
            )}
          </div>
          <div>
            <h4 className="font-bold text-white uppercase tracking-wider">
              {t(
                'Service Worker Background Sync (Supabase)',
                'Фоновая синхронизация Service Worker (Supabase)'
              )}
            </h4>
            <p className="text-slate-400 text-xs mt-0.5">
              {t(
                "Internet yo'q paytda ham buyurtma va nakladnoy kiriting — 'Sync' tugmasi yoki aloqa tiklanishi bilan ma'lumotlar avtomatik Supabase'ga uzatiladi.",
                'Вводите заказы и накладные даже без интернета — при нажатии «Sync» или восстановлении сети данные автоматически уйдут в Supabase.'
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border ${
              isOnline
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            {isOnline ? t('Onlayn', 'Онлайн') : t('Oflayn', 'Офлайн')}
          </span>
          <span className="px-2.5 py-1 rounded-lg font-mono text-[11px] bg-slate-900 border border-slate-700 text-slate-300">
            {bgSyncSupported ? 'BackgroundSync API' : 'Auto-Retry Queue'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
          <div className="text-slate-400 text-[11px]">
            {t('Navbatdagi yozuvlar', 'В очереди')}
          </div>
          <div className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
            {pendingCount}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
          <div className="text-slate-400 text-[11px]">
            {t('Sinxronlash rejimi', 'Режим синхронизации')}
          </div>
          <div className="text-xs font-bold text-cyan-300 mt-1">
            {supabaseConfigured
              ? supabaseTableMissing
                ? t('Supabase (Jadval kutilmoqda)', 'Supabase (Нужна таблица)')
                : 'Supabase Cloud'
              : t('Server lokal zaxirasi', 'Локальное зеркало сервера')}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
          <div className="text-slate-400 text-[11px]">
            {t('Oxirgi sinxronizatsiya', 'Последняя синхронизация')}
          </div>
          <div className="text-xs font-bold text-emerald-300 font-mono tabular-nums mt-1">
            {lastSyncedAt
              ? new Date(lastSyncedAt).toLocaleString()
              : t('Hali qilinmagan', 'Не выполнялась')}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
          <div className="text-slate-400 text-[11px]">
            {t('Fon vazifasi holati', 'Фоновая задача')}
          </div>
          <div className="text-xs font-bold text-slate-200 mt-1">
            {bgSyncRegistered
              ? t('SW navbatda kutmoqda', 'Ожидает сеть в SW')
              : lastSyncMode === 'supabase'
              ? t('Faol va tayyor', 'Активна и готова')
              : t('Tayyor', 'Готово')}
          </div>
        </div>
      </div>

      {/* Live Storage & Quota Monitor */}
      <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-300">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h5 className="font-bold text-slate-100 uppercase tracking-wide text-[11px]">
                {t('Xotira va baza kvotasi (Supabase + Brauzer)', 'Память и квота базы данных (Supabase + Браузер)')}
              </h5>
              <p className="text-[11px] text-slate-400">
                {t(
                  "Supabase Free tarifida 500 MB (Pro'da 8 GB) PostgreSQL bazasi beriladi. Quyida real band qilingan hajm ko'rsatilgan.",
                  'На бесплатном тарифе Supabase даёт 500 MB базы PostgreSQL (на Pro — 8 GB). Ниже указан реальный занятый объём.'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSelectedPlanMb(500)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  selectedPlanMb === 500
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Free · 500 MB
              </button>
              <button
                type="button"
                onClick={() => setSelectedPlanMb(8192)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  selectedPlanMb === 8192
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Pro · 8 GB
              </button>
            </div>

            <button
              type="button"
              onClick={() => void refreshStorageStats()}
              disabled={storageLoading}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${storageLoading ? 'animate-spin' : ''}`} />
              <span>{t('Yangilash', 'Обновить')}</span>
            </button>
          </div>
        </div>

        {storageError && (
          <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/30 text-rose-200 text-[11px]">
            {storageError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {/* Cloud / Supabase DB Quota */}
          <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-cyan-400 shrink-0" />
                <div>
                  <div className="font-bold text-slate-100 text-xs">
                    {serverStorage?.configured
                      ? t('Supabase Cloud Bazasi (PostgreSQL)', 'Облачная база Supabase (PostgreSQL)')
                      : t('Server Zaxira Fayli (Supabase ulanmagan)', 'Локальный кэш сервера (Supabase не подключён)')}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {serverStorage?.configured
                      ? serverStorage.supabaseTableMissing
                        ? t(
                            "Supabase kalitlari bor, lekin jadvallar hali yaratilmagan — SQL'ni ishga tushiring.",
                            'Ключи Supabase заданы, но таблицы ещё не созданы — выполните SQL.'
                          )
                        : serverStorage.supabaseRpcAvailable
                        ? t("To'liq PostgreSQL hajmi (pg_database_size)", 'Точный размер БД (pg_database_size)')
                        : t('ERP jadvallari hajmi (snapshots + queue)', 'Объём таблиц ERP (snapshots + queue)')
                      : t(
                          "Hozircha ma'lumotlar server lokal faylida va brauzerda saqlanmoqda (Supabase env kalitlari kiritilmagan).",
                          'Сейчас данные хранятся на сервере локально и в браузере (ключи Supabase ещё не заданы).'
                        )}
                  </div>
                </div>
              </div>
              <span className={`font-mono font-bold tabular-nums text-xs shrink-0 ${cloudTone.textClass}`}>
                {cloudPercent.toFixed(2)}%
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="h-2.5 w-full rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${cloudTone.barClass}`}
                  style={{ width: `${Math.max(effectiveCloudBytes > 0 ? 2 : 0, cloudPercent)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
                <span>
                  {t('Band:', 'Занято:')} <strong className="text-white">{formatBytes(effectiveCloudBytes)}</strong>
                </span>
                <span>
                  {t("Bo'sh:", 'Свободно:')}{' '}
                  <strong className="text-emerald-300">{formatBytes(remainingCloudBytes)}</strong> /{' '}
                  {selectedPlanMb >= 1024 ? `${selectedPlanMb / 1024} GB` : `${selectedPlanMb} MB`}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800/80 text-[11px]">
              <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800/70">
                <div className="text-slate-400">
                  {serverStorage?.configured
                    ? t('Snapshotlar (erp_sync_snapshots)', 'Снимки (erp_sync_snapshots)')
                    : t('Server snapshot hajmi', 'Размер серверного снимка')}
                </div>
                <div className="font-mono font-bold text-slate-100 tabular-nums mt-0.5">
                  {serverStorage?.configured
                    ? `${formatBytes(serverStorage.cloud.snapshotsBytes)} · ${serverStorage.cloud.snapshotsCount} ${t('ta', 'шт')}`
                    : formatBytes(serverStorage?.mirror.snapshotBytes || 0)}
                </div>
              </div>

              <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800/70">
                <div className="text-slate-400">
                  {serverStorage?.configured
                    ? t('Tarix navbati (erp_sync_queue)', 'Очередь (erp_sync_queue)')
                    : t('Sinxronlangan voqealar', 'Синхр. событий')}
                </div>
                <div className="font-mono font-bold text-slate-100 tabular-nums mt-0.5">
                  {serverStorage?.configured
                    ? `${formatBytes(serverStorage.cloud.queueBytes)} · ${serverStorage.cloud.queueCount} ${t('ta', 'шт')}`
                    : `${serverStorage?.mirror.syncedQueueTotal ?? 0} ${t('ta', 'шт')}`}
                </div>
              </div>
            </div>
          </div>

          {/* Browser Local Storage + IndexedDB */}
          <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-indigo-400 shrink-0" />
                <div>
                  <div className="font-bold text-slate-100 text-xs">
                    {t('Brauzer Xotirasi (localStorage + IndexedDB)', 'Память браузера (localStorage + IndexedDB)')}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t(
                      'Tezkor jadvallar localStorage (5 MB limit), avto-zaxira esa IndexedDB ichida saqlanadi.',
                      'Таблицы хранятся в localStorage (лимит 5 MB), авто-бэкапы — в IndexedDB.'
                    )}
                  </div>
                </div>
              </div>
              <span className={`font-mono font-bold tabular-nums text-xs shrink-0 ${localTone.textClass}`}>
                {localStorageStats.percentUsed.toFixed(1)}%
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="h-2.5 w-full rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${localTone.barClass}`}
                  style={{ width: `${Math.max(localStorageStats.totalBytes > 0 ? 2 : 0, localStorageStats.percentUsed)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
                <span>
                  localStorage: <strong className="text-white">{formatBytes(localStorageStats.totalBytes)}</strong> /{' '}
                  {formatBytes(localStorageStats.quotaBytes, 0)} ({localStorageStats.keysCount} {t('kalit', 'кл.')})
                </span>
                {originQuota.supported && (
                  <span>
                    IndexedDB / Origin:{' '}
                    <strong className="text-cyan-300">
                      {formatBytes(originQuota.indexedDbBytes ?? originQuota.usageBytes)}
                    </strong>{' '}
                    / {formatBytes(originQuota.quotaBytes, 0)}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1 border-t border-slate-800/80 text-[11px]">
              {localStorageStats.categories
                .filter((cat) => cat.bytes > 0 || cat.key === 'orders' || cat.key === 'images')
                .map((cat) => (
                  <div key={cat.key} className="flex items-center justify-between gap-2">
                    <span className="text-slate-400 truncate">{categoryLabels[cat.key]}</span>
                    <span className="font-mono text-slate-200 tabular-nums shrink-0">
                      {formatBytes(cat.bytes)}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      </div>

      {lastError && (
        <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/30 text-rose-200 text-xs">
          {lastError}
        </div>
      )}

      {pendingItems.length > 0 && (
        <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-200">
              {t("Navbatdagi oflayn o'zgarishlar", 'Офлайн-изменения в очереди')} ({pendingCount})
            </span>
            <button
              type="button"
              onClick={() => void clearQueue()}
              className="text-rose-400 hover:text-rose-300 flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('Navbatni tozalash', 'Очистить очередь')}</span>
            </button>
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
            {pendingItems.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800"
              >
                <span className="text-slate-200 truncate">{item.summary}</span>
                <span className="font-mono text-[10px] text-amber-300 shrink-0">
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleSyncNow()}
          disabled={isSyncing}
          className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>
            {isSyncing
              ? t('Sinxronlanmoqda...', 'Синхронизация...')
              : t('Sync (Supabase bilan sinxronlash)', 'Sync (Синхронизировать с Supabase)')}
          </span>
        </button>

        <button
          type="button"
          onClick={() => void handlePull()}
          disabled={!isOnline || pulling}
          className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
        >
          <Download className={`w-4 h-4 ${pulling ? 'animate-bounce' : ''}`} />
          <span>
            {t("Supabase'dan oxirgi holatni yuklash", 'Загрузить состояние из Supabase')}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setShowSql((v) => !v)}
          className="px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Database className="w-4 h-4 text-cyan-400" />
          <span>{t('Supabase SQL Jadval', 'SQL Таблицы Supabase')}</span>
        </button>
      </div>

      {pendingPullConfirm && (
        <div className="rounded-xl bg-amber-950/35 border border-amber-500/40 p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-amber-200 text-xs">
                {t(
                  "Diqqat! Ma'lumotlar ustidan yozilishining oldini olish",
                  'Внимание! Защита от перезаписи ваших данных'
                )}
              </div>
              <div className="text-[11px] text-slate-300 tabular-nums">
                {t('Joriy brauzerda:', 'В текущем браузере:')}{' '}
                <strong>{pendingPullConfirm.riskSummary.localCounts.orders}</strong> {t('zakaz', 'заказов')} ·{' '}
                <strong>{pendingPullConfirm.riskSummary.localCounts.packingRows}</strong> {t('tara', 'тар')} ·{' '}
                {t('Bulutda:', 'В облаке:')}{' '}
                <strong>{pendingPullConfirm.riskSummary.incomingCounts.orders}</strong> {t('zakaz', 'заказов')} ·{' '}
                <strong>{pendingPullConfirm.riskSummary.incomingCounts.packingRows}</strong> {t('tara', 'тар')}
              </div>
              {pendingPullConfirm.riskSummary.isIncomingEmpty && (
                <div className="text-[11px] text-rose-300 font-semibold">
                  {t(
                    "Bulutdagi nusxa bo'sh. To'liq almashtirsangiz joriy ma'lumotlar avto-zaxiraga olinadi, lekin birlashtirish xavfsizroq.",
                    'Снимок в облаке пуст. При замене будет создан авто-бэкап, но безопаснее использовать объединение.'
                  )}
                </div>
              )}
              {pendingPullConfirm.riskSummary.containsSampleOrderCodes && (
                <div className="text-[11px] text-amber-300 font-semibold">
                  {t(
                    "Bulut nusxasida test/namuna zakazlar (MOS-2610.01 / TM-2609.55) aniqlandi — xavfsiz birlashtirish joriy zakazlaringizni saqlab qoladi.",
                    'В облачном снимке обнаружены тестовые заказы — безопасное объединение сохранит ваши реальные данные.'
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleConfirmPullMode('merge')}
              disabled={pulling}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer whitespace-nowrap"
            >
              {t('Xavfsiz birlashtirish (Tavsiya)', 'Безопасно объединить (Рекомендуется)')}
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmPullMode('replace')}
              disabled={pulling}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-rose-200 font-semibold cursor-pointer whitespace-nowrap"
            >
              {t('Avto-zaxira olib almashtirish', 'Заменить (с авто-бэкапом)')}
            </button>
            <button
              type="button"
              onClick={() => setPendingPullConfirm(null)}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
            >
              {t('Bekor qilish', 'Отмена')}
            </button>
          </div>
        </div>
      )}

      {showSql && (
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-300 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              {t(
                "Supabase SQL Editor'da ishga tushiring:",
                'Выполните в Supabase SQL Editor:'
              )}
            </span>
            <button
              type="button"
              onClick={() => void handleCopySql()}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              {copiedSql ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{t('Nusxalandi', 'Скопировано')}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>{t('Nusxalash', 'Копировать')}</span>
                </>
              )}
            </button>
          </div>
          <pre className="text-[11px] font-mono text-emerald-300 overflow-x-auto leading-relaxed">
            {SUPABASE_SYNC_SQL}
          </pre>
        </div>
      )}
    </div>
  );
}
