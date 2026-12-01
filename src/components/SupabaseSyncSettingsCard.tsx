import React, { useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Copy,
  Database,
  Download,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Language } from '../locales';
import { useBackgroundSync } from '../hooks/useBackgroundSync';

interface SupabaseSyncSettingsCardProps {
  lang: Language;
  onShowToast?: (msg: string) => void;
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
);`;

export default function SupabaseSyncSettingsCard({
  lang,
  onShowToast,
}: SupabaseSyncSettingsCardProps) {
  const isRu = lang === 'ru';
  const t = (uz: string, ru: string) => (isRu ? ru : uz);

  const [showSql, setShowSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [pulling, setPulling] = useState(false);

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
    },
    onSyncError(err) {
      onShowToast?.(err);
    },
  });

  const handleSyncNow = async () => {
    const res = await triggerSync();
    if (res.status === 'queued_offline') {
      onShowToast?.(res.message);
    }
  };

  const handlePull = async () => {
    setPulling(true);
    try {
      const res = await pullFromSupabase();
      if (res.success && res.hasData) {
        onShowToast?.(
          t(
            "Ma'lumotlar server / Supabase'dan muvaffaqiyatli yuklandi!",
            'Данные успешно восстановлены с сервера / Supabase!'
          )
        );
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

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SYNC_SQL);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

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
