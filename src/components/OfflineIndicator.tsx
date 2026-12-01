import React, { useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { Language } from '../locales';
import { useBackgroundSync } from '../hooks/useBackgroundSync';

interface OfflineIndicatorProps {
  lang?: Language;
  onSyncNotify?: (
    title: string,
    message: string,
    type: 'info' | 'warning' | 'success' | 'alert'
  ) => void;
}

export default function OfflineIndicator({
  lang = 'uz',
  onSyncNotify,
}: OfflineIndicatorProps) {
  const isRu = lang === 'ru';
  const { isOnline, pendingCount, isSyncing, triggerSync } = useBackgroundSync({
    onSynced(res) {
      onSyncNotify?.(
        isRu ? 'Фоновая синхронизация завершена' : 'Background Sync yakunlandi',
        res.message ||
          (isRu ? 'Данные отправлены в Supabase' : "Ma'lumotlar sinxronlandi"),
        res.supabaseTableMissing ? 'warning' : 'success'
      );
    },
  });
  const [queuedFeedback, setQueuedFeedback] = useState(false);

  if (isOnline && pendingCount === 0) return null;

  const handleQuickSync = async () => {
    const res = await triggerSync();
    if (res.status === 'queued_offline') {
      setQueuedFeedback(true);
      setTimeout(() => setQueuedFeedback(false), 3000);
    }
  };

  return (
    <div
      role="status"
      className={`fixed bottom-16 lg:bottom-4 left-4 z-50 flex items-center gap-2.5 rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-md ${
        !isOnline
          ? 'bg-amber-950/95 border-amber-500/40 text-amber-100'
          : 'bg-slate-900/95 border-cyan-500/40 text-cyan-100'
      }`}
    >
      {!isOnline ? (
        <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
      ) : (
        <RefreshCw
          className={`w-4 h-4 text-cyan-400 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
        />
      )}

      <span className="leading-snug">
        {!isOnline
          ? isRu
            ? `Офлайн режим${pendingCount > 0 ? ` • в очереди: ${pendingCount}` : ''}`
            : `Oflayn rejim${pendingCount > 0 ? ` • navbatda: ${pendingCount}` : ''}`
          : isRu
          ? `Ожидает синхронизации: ${pendingCount}`
          : `Sinxronlash kutilmoqda: ${pendingCount}`}
      </span>

      <button
        type="button"
        onClick={() => void handleQuickSync()}
        disabled={isSyncing}
        className="ml-1 inline-flex items-center gap-1 rounded-lg bg-white/15 hover:bg-white/25 px-2.5 py-1 text-[11px] font-bold text-white transition-colors cursor-pointer disabled:opacity-60"
      >
        <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
        <span>
          {queuedFeedback
            ? isRu
              ? 'В очереди'
              : 'Navbatda'
            : 'Sync'}
        </span>
      </button>
    </div>
  );
}
