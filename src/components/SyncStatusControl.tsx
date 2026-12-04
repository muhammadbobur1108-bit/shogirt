import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  Download,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Language } from '../locales';
import { useBackgroundSync } from '../hooks/useBackgroundSync';

interface SyncStatusControlProps {
  lang: Language;
  onSyncNotify?: (
    title: string,
    message: string,
    type: 'info' | 'warning' | 'success' | 'alert'
  ) => void;
}

export default function SyncStatusControl({
  lang,
  onSyncNotify,
}: SyncStatusControlProps) {
  const isRu = lang === 'ru';
  const t = (uz: string, ru: string) => (isRu ? ru : uz);

  const [isOpen, setIsOpen] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [pendingPullConfirm, setPendingPullConfirm] = useState<{
    incomingSnapshot: Partial<import('../lib/offlineSyncQueue').ErpSyncSnapshot>;
    riskSummary: import('../lib/dataProtection').SnapshotOverwriteRisk;
    updatedAt?: string | null;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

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
      onSyncNotify?.(
        t('Background Sync yakunlandi', 'Фоновая синхронизация завершена'),
        res.message ||
          t(
            "Ma'lumotlar muvaffaqiyatli sinxronlandi",
            'Данные успешно синхронизированы'
          ),
        res.supabaseTableMissing ? 'warning' : 'success'
      );
    },
    onSyncError(errMsg) {
      onSyncNotify?.(
        t('Sinxronizatsiya xatosi', 'Ошибка синхронизации'),
        errMsg,
        'alert'
      );
    },
  });

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  const handleSyncClick = async () => {
    const result = await triggerSync();
    if (result.status === 'queued_offline') {
      onSyncNotify?.(
        t('Oflayn navbatga olindi', 'Добавлено в офлайн-очередь'),
        result.message,
        'warning'
      );
    }
  };

  const handlePullClick = async () => {
    setIsPulling(true);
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
        onSyncNotify?.(
          t("Supabase'dan xavfsiz tiklandi", 'Безопасно восстановлено из Supabase'),
          t(
            "Joriy ma'lumotlaringiz saqlangan holda bulutdagi yozuvlar birlashtirildi.",
            'Данные из облака объединены без удаления текущих записей.'
          ),
          'success'
        );
      } else if (res.success && !res.hasData) {
        onSyncNotify?.(
          t("Ma'lumot topilmadi", 'Данные не найдены'),
          t(
            'Bazaga hali snapshot sinxronlanmagan.',
            'Снимок данных ещё не отправлен на сервер.'
          ),
          'info'
        );
      } else {
        onSyncNotify?.(
          t('Yuklashda xatolik', 'Ошибка загрузки'),
          res.error || 'Error',
          'alert'
        );
      }
    } finally {
      setIsPulling(false);
    }
  };

  const handleConfirmPullMode = async (mode: 'merge' | 'replace') => {
    if (!pendingPullConfirm) return;
    setIsPulling(true);
    try {
      await applyPulledSnapshot(pendingPullConfirm.incomingSnapshot, mode);
      setPendingPullConfirm(null);
      onSyncNotify?.(
        mode === 'merge'
          ? t('Xavfsiz birlashtirildi', 'Безопасно объединено')
          : t("Zaxira bilan tiklandi", 'Восстановлено с бэкапом'),
        mode === 'merge'
          ? t(
              "Oldingi zakazlaringiz saqlandi va bulutdagi ma'lumotlar qo'shildi.",
              'Ваши прежние заказы сохранены, добавлены данные из облака.'
            )
          : t(
              "Oldingi holatdan avto-zaxira olindi va tanlangan nusxa yuklandi.",
              'Создан авто-бэкап прежнего состояния и загружен снимок.'
            ),
        'success'
      );
    } finally {
      setIsPulling(false);
    }
  };

  const formattedLastSync = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <div className="relative flex items-center shrink-0" ref={containerRef}>
      <div className="flex items-center rounded-xl border border-slate-700/80 bg-slate-900 shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => void handleSyncClick()}
          disabled={isSyncing}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-bold transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap ${
            !isOnline
              ? 'text-amber-300 hover:bg-amber-500/15'
              : pendingCount > 0
              ? 'text-cyan-300 hover:bg-cyan-500/15'
              : 'text-emerald-300 hover:bg-emerald-500/15'
          }`}
          title={t(
            'Supabase bilan sinxronlash (Background Sync)',
            'Синхронизация с Supabase (Background Sync)'
          )}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
          />
          <span>{isSyncing ? t('Sync...', 'Синхр...') : 'Sync'}</span>
          {pendingCount > 0 && (
            <span className="ml-0.5 px-1.5 py-0.2 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 font-mono tabular-nums text-[10px]">
              {pendingCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          aria-label="Sync details"
          className="px-1.5 py-1.5 border-l border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          />
        </button>
      </div>

      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 rounded-2xl border border-slate-700/80 bg-slate-950/95 backdrop-blur-xl shadow-2xl p-4 z-50 text-xs space-y-3">
          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-800">
            <div className="flex items-center gap-2">
              {isOnline ? (
                <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <CloudOff className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <div>
                <h4 className="font-bold text-white text-xs">
                  {t(
                    'Supabase Background Sync',
                    'Фоновая синхронизация Supabase'
                  )}
                </h4>
                <p className="text-[11px] text-slate-400">
                  {isOnline
                    ? supabaseConfigured
                      ? t('Supabase ulangan (Onlayn)', 'Supabase подключён (Онлайн)')
                      : t('Onlayn • Lokal server zaxirasi', 'Онлайн • Локальное зеркало сервера')
                    : t(
                        "Internet yo'q — o'zgarishlar navbatga yozilmoqda",
                        'Нет сети — изменения пишутся в очередь'
                      )}
                </p>
              </div>
            </div>

            <span
              className={`px-2 py-0.5 rounded-md font-mono text-[10px] border ${
                bgSyncSupported
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              {bgSyncSupported ? 'SW Sync' : 'Auto Retry'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-xl bg-slate-900 border border-slate-800 p-2.5">
              <div className="text-slate-400">
                {t('Navbatdagi yozuvlar', 'В очереди')}
              </div>
              <div className="text-sm font-bold text-white font-mono tabular-nums mt-0.5">
                {pendingCount}
              </div>
            </div>
            <div className="rounded-xl bg-slate-900 border border-slate-800 p-2.5">
              <div className="text-slate-400">
                {t("Oxirgi sinxron", 'Последняя синхр.')}
              </div>
              <div className="text-xs font-bold text-cyan-300 font-mono tabular-nums mt-0.5">
                {formattedLastSync || '—'}
              </div>
            </div>
          </div>

          {bgSyncRegistered && !isOnline && (
            <div className="rounded-xl bg-amber-950/50 border border-amber-500/30 p-2.5 text-[11px] text-amber-200 flex items-start gap-2">
              <RefreshCw className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>
                {t(
                  "Background Sync faol: internet paydo bo'lishi bilan Service Worker ma'lumotlarni avtomatik yuboradi.",
                  'Background Sync активен: Service Worker отправит данные автоматически при появлении интернета.'
                )}
              </span>
            </div>
          )}

          {supabaseTableMissing && (
            <div className="rounded-xl bg-amber-950/40 border border-amber-500/30 p-2.5 text-[11px] text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>
                {t(
                  "Serverga saqlandi. Supabase'da `erp_sync_snapshots` jadvalini yarating (Sozlamalar -> Ma'lumotlar bazasi).",
                  'Сохранено на сервере. Создайте таблицу `erp_sync_snapshots` в Supabase (Настройки -> База данных).'
                )}
              </span>
            </div>
          )}

          {lastError && (
            <div className="rounded-xl bg-rose-950/50 border border-rose-500/30 p-2.5 text-[11px] text-rose-200">
              {lastError}
            </div>
          )}

          {pendingItems.length > 0 ? (
            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>{t("Sinxronlanmagan o'zgarishlar", 'Несинхронизированные изменения')}</span>
                <button
                  type="button"
                  onClick={() => void clearQueue()}
                  className="text-rose-400 hover:text-rose-300 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t('Tozalash', 'Очистить')}</span>
                </button>
              </div>
              {pendingItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-slate-200 font-medium truncate">
                      {item.summary}
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono">
                      {item.entityType} •{' '}
                      {new Date(item.updatedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0 ${
                      item.status === 'failed'
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {item.status === 'failed' ? `retry ${item.retryCount}` : 'queued'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-2.5 text-[11px] text-slate-400 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {lastSyncMode === 'supabase'
                  ? t(
                      "Barcha ma'lumotlar Supabase bilan sinxronlangan.",
                      'Все данные синхронизированы с Supabase.'
                    )
                  : t(
                      "Kutilayotgan oflayn o'zgarishlar yo'q.",
                      'Ожидающих офлайн-изменений нет.'
                    )}
              </span>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleSyncClick()}
              disabled={isSyncing}
              className="flex-1 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span>
                {isOnline
                  ? t('Hozir Sync qilish', 'Синхронизировать сейчас')
                  : t('Sync navbatiga yozish', 'Поставить в Sync')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handlePullClick()}
              disabled={!isOnline || isPulling}
              className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold border border-slate-700 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              title={t(
                "Supabase'dan so'nggi nusxani yuklash",
                'Загрузить последний снимок из Supabase'
              )}
            >
              <Download className={`w-3.5 h-3.5 ${isPulling ? 'animate-bounce' : ''}`} />
              <span>{t('Yuklash', 'Скачать')}</span>
            </button>
          </div>

          {pendingPullConfirm && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 p-3 space-y-2.5 text-[11px]">
              <div className="flex items-start gap-2 text-amber-200 font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div>
                    {t(
                      "Ma'lumotlar ustidan yozilishidan himoya",
                      'Защита от перезаписи данных'
                    )}
                  </div>
                  <div className="text-[10px] font-normal text-amber-100/80 mt-0.5 tabular-nums">
                    {t('Sizda:', 'У вас:')} {pendingPullConfirm.riskSummary.localCounts.orders} {t('zakaz', 'зак.')} ·{' '}
                    {t('Bulutda:', 'В облаке:')} {pendingPullConfirm.riskSummary.incomingCounts.orders} {t('zakaz', 'зак.')}
                  </div>
                  {pendingPullConfirm.riskSummary.isIncomingEmpty && (
                    <div className="text-[10px] text-rose-300 mt-1">
                      {t(
                        "Bulutdagi nusxa bo'sh! Almashtirish tavsiya etilmaydi.",
                        'Снимок в облаке пустой! Полная замена не рекомендуется.'
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleConfirmPullMode('merge')}
                  disabled={isPulling}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer whitespace-nowrap"
                >
                  {t('Xavfsiz birlashtirish (Tavsiya)', 'Безопасно объединить (Реком.)')}
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleConfirmPullMode('replace')}
                    disabled={isPulling}
                    className="flex-1 py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-rose-200 font-semibold cursor-pointer whitespace-nowrap"
                  >
                    {t('Almashtirish', 'Заменить')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingPullConfirm(null)}
                    className="py-1.5 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                  >
                    {t('Bekor', 'Отмена')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
