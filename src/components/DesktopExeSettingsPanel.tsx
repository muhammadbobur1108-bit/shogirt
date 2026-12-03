import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderArchive,
  Laptop,
  MonitorDown,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { Language } from '../locales';
import { getAuthHeaders } from '../lib/authClient';
import { DesktopVersionInfo, compareSemver } from '../lib/desktopHelper';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface DesktopExeSettingsPanelProps {
  lang: Language;
  onShowToast?: (msg: string) => void;
}

const CLIENT_APP_VERSION = '1.2.0';

export default function DesktopExeSettingsPanel({
  lang,
  onShowToast,
}: DesktopExeSettingsPanelProps) {
  const isRu = lang === 'ru';
  const t = useCallback((uz: string, ru: string) => (isRu ? ru : uz), [isRu]);
  const isOnline = useOnlineStatus();

  const {
    isInstallable,
    isInstalled,
    isElectron,
    isIOS,
    needRefresh,
    offlineReady,
    install,
    checkForSwUpdate,
    applyUpdate,
  } = usePWAInstall();

  const [versionInfo, setVersionInfo] = useState<DesktopVersionInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<string | null>(null);
  const [downloadingItem, setDownloadingItem] = useState<
    null | 'exe' | 'kit' | 'launcher'
  >(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [needsRelogin, setNeedsRelogin] = useState<boolean>(false);
  const [showIOSGuide, setShowIOSGuide] = useState<boolean>(false);

  const fetchServerVersion = useCallback(async () => {
    try {
      const res = await fetch('/api/desktop/version', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as DesktopVersionInfo;
        setVersionInfo(data);
        return data;
      }
    } catch {
      // offline or unreachable
    }
    return null;
  }, []);

  useEffect(() => {
    void fetchServerVersion();
  }, [fetchServerVersion]);

  const serverHasNewerVersion = Boolean(
    versionInfo?.version &&
      compareSemver(versionInfo.version, CLIENT_APP_VERSION) > 0
  );
  const hasAnyUpdate = needRefresh || serverHasNewerVersion;

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateStatusMsg(null);
    setDownloadError(null);
    try {
      const [info, swNeedsRefresh] = await Promise.all([
        fetchServerVersion(),
        checkForSwUpdate(),
      ]);
      const newer = Boolean(
        info?.version && compareSemver(info.version, CLIENT_APP_VERSION) > 0
      );
      if (swNeedsRefresh || newer || needRefresh) {
        setUpdateStatusMsg(
          t(
            `Yangi versiya mavjud (${info?.version || CLIENT_APP_VERSION}). Yuklab olib yangilashingiz mumkin.`,
            `Доступно обновление (${info?.version || CLIENT_APP_VERSION}). Нажмите «Установить обновление».`
          )
        );
      } else {
        setUpdateStatusMsg(
          t(
            `Sizda eng so'nggi versiya (v${info?.version || CLIENT_APP_VERSION}) o'rnatilgan.`,
            `У вас установлена последняя версия (v${info?.version || CLIENT_APP_VERSION}).`
          )
        );
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleApplyUpdate = async () => {
    onShowToast?.(
      t('Yangi imkoniyatlar yuklanmoqda...', 'Загрузка новых функций...')
    );
    await applyUpdate();
  };

  const triggerProtectedDownload = async (
    endpoint: string,
    fallbackFileName: string,
    kind: 'exe' | 'kit' | 'launcher'
  ) => {
    setDownloadError(null);
    setDownloadingItem(kind);
    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        credentials: 'include',
        headers: getAuthHeaders(),
      });
      if (res.status === 401) {
        setNeedsRelogin(true);
        throw new Error(
          t(
            'Server qayta ishga tushgani uchun sessiya yangilanishi kerak. «Qayta kirish» tugmasini bosing.',
            'Сервер был перезапущен, требуется обновить сессию. Нажмите «Войти заново».'
          )
        );
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(
          errData?.error ||
            t(
              `Yuklab olishda xatolik (HTTP ${res.status})`,
              `Ошибка загрузки (HTTP ${res.status})`
            )
        );
      }
      setNeedsRelogin(false);

      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const match = /filename="?([^";]+)"?/i.exec(cd);
      const fileName = match?.[1] || fallbackFileName;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      onShowToast?.(
        t(
          `"${fileName}" yuklab olindi!`,
          `Файл "${fileName}" успешно скачан!`
        )
      );
    } catch (err: any) {
      setDownloadError(
        err?.message ||
          t('Faylni yuklab boʻlmadi.', 'Не удалось скачать файл.')
      );
    } finally {
      setDownloadingItem(null);
    }
  };

  const isLocalHostRuntime =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');

  const runtimeModeLabel = isElectron
    ? t('Windows Desktop (.EXE · 127.0.0.1)', 'Windows Desktop (.EXE · 127.0.0.1)')
    : versionInfo?.localOnlyMode || isLocalHostRuntime
    ? t('Faqat lokal kompyuter (127.0.0.1)', 'Только локальный ПК (127.0.0.1)')
    : isInstalled
    ? t('Mustaqil Desktop oyna (PWA)', 'Отдельное окно (PWA)')
    : t('Veb-brauzer rejimi', 'Веб-браузер');

  const releaseList =
    versionInfo?.releaseNotes?.[isRu ? 'ru' : 'uz'] || [
      t(
        'AI Agent: barcha ERP maʼlumotlarini tekshirish',
        'AI-агент: полная проверка данных ERP'
      ),
      t(
        'Kompyuter (.EXE) ishga tushirgich va oflayn kesh',
        'Настольный запуск (.EXE) и автономный кэш'
      ),
      t(
        'Sozlamalar orqali yangi versiyalarni yuklab olish',
        'Загрузка обновлений прямо из Настроек'
      ),
    ];

  return (
    <div className="space-y-5">
      {/* 1. Version & Update Control Header */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <Laptop className="w-5 h-5 text-cyan-400 shrink-0" />
              <h4 className="font-bold text-white text-base">
                {t(
                  'Kompyuter dasturi (.EXE) va Yangilanishlar',
                  'Настольная программа (.EXE) и Обновления'
                )}
              </h4>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{t('Joriy versiya:', 'Текущая версия:')}</span>
              <span className="font-mono tabular-nums text-slate-200 font-semibold">
                v{CLIENT_APP_VERSION}
              </span>
              <span aria-hidden="true">·</span>
              <span>{runtimeModeLabel}</span>
              <span aria-hidden="true">·</span>
              <span className={isOnline ? 'text-emerald-400' : 'text-amber-400'}>
                {isOnline ? t('Onlayn', 'В сети') : t('Oflayn', 'Офлайн')}
              </span>
              {offlineReady && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-cyan-300">
                    {t('Oflayn kesh tayyor', 'Офлайн-кэш готов')}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCheckUpdates()}
              disabled={checkingUpdate}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
              />
              <span>
                {checkingUpdate
                  ? t('Tekshirilmoqda...', 'Проверка...')
                  : t('Yangilanishni tekshirish', 'Проверить обновления')}
              </span>
            </button>

            {hasAnyUpdate && (
              <button
                type="button"
                onClick={() => void handleApplyUpdate()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {t(
                    'Yangi imkoniyatlarni yuklash va yangilash',
                    'Загрузить и применить обновление'
                  )}
                </span>
              </button>
            )}
          </div>
        </div>

        {updateStatusMsg && (
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/25 px-4 py-3 text-xs text-cyan-100 flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>{updateStatusMsg}</span>
          </div>
        )}

        {downloadError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-3">
            <span>{downloadError}</span>
            {needsRelogin && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('shogirt:auth-expired'))}
                className="px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold text-xs cursor-pointer whitespace-nowrap"
              >
                {t('Qayta kirish', 'Войти заново')}
              </button>
            )}
          </div>
        )}

        {/* Latest Release Features Summary */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-300">
              {t(
                `So'nggi versiyadagi imkoniyatlar (v${versionInfo?.version || CLIENT_APP_VERSION})`,
                `Возможности текущей версии (v${versionInfo?.version || CLIENT_APP_VERSION})`
              )}
            </span>
            {versionInfo?.buildTimestamp && (
              <span className="font-mono tabular-nums text-slate-400">
                {new Date(versionInfo.buildTimestamp).toLocaleString()}
              </span>
            )}
          </div>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-slate-300">
            {releaseList.map((note, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2 rounded-lg bg-slate-900/70 border border-slate-800 px-3 py-2"
              >
                <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                <span>{note}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* 2. Install & Download Options Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Option A: Windows .EXE Installer / Offline Builder Kit */}
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <FolderArchive className="w-5 h-5 text-amber-400 shrink-0" />
                <h5 className="text-sm font-bold text-white">
                  {t(
                    'Windows (.EXE) Oflayn Dastur Toʻplami',
                    'Офлайн-пакет для Windows (.EXE)'
                  )}
                </h5>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                Electron x64
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {t(
                "Dasturni to'liq kompyuterga .exe formatida o'rnatish yoki lokal serverda internetga bog'lanmasdan ishlatish uchun barcha tayyor fayllarni yuklab oling.",
                'Скачайте готовый комплект для сборки полноценного установщика .exe (NSIS + Portable) и автономного запуска ERP на компьютере Windows.'
              )}
            </p>

            <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-3.5 space-y-1.5 text-xs text-slate-300 leading-relaxed">
              <div className="font-semibold text-white">
                {t('.EXE yaratish qoʻllanmasi (Windows 10/11):', 'Пошаговая инструкция сборки .EXE (Windows 10/11):')}
              </div>
              <div>
                1.{' '}
                {t(
                  'Kompyuterda Node.js (LTS) oʻrnatilgan boʻlsin (nodejs.org).',
                  'Убедитесь, что на ПК установлен Node.js LTS (nodejs.org).'
                )}
              </div>
              <div>
                2.{' '}
                {t(
                  'Pastdagi «Windows .EXE Toʻplamini Yuklash (.ZIP)» tugmasini bosing va arxivni alohida papkaga oching (Extract All).',
                  'Нажмите «Скачать пакет Windows .EXE (.ZIP)» ниже и распакуйте архив в отдельную папку.'
                )}
              </div>
              <div>
                3.{' '}
                {t(
                  'Papka ichidagi Build-Windows-EXE.bat faylini ikki marta bosing — bir necha daqiqada release\\ papkasida faqat lokal kompyuterda (127.0.0.1) ishlaydigan Shogirt-ERP-x64.exe yaratiladi.',
                  'Запустите Build-Windows-EXE.bat — через пару минут в папке release\\ появится готовый Shogirt-ERP-x64.exe для автономной работы только на этом ПК (127.0.0.1).'
                )}
              </div>
              <div>
                4.{' '}
                {t(
                  "Tezkor lokal ishga tushirish uchun papka ichidagi Start-Local-Server.bat faylini bosing — dastur faqat shu kompyuterda (127.0.0.1:3000) internet va bulutsiz ishlaydi.",
                  'Для быстрого локального запуска без сборки .exe откройте Start-Local-Server.bat из архива — ERP запустится строго на 127.0.0.1:3000.'
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            {versionInfo?.hasExeInstaller && versionInfo.exeFileName && (
              <button
                type="button"
                disabled={downloadingItem !== null}
                onClick={() =>
                  void triggerProtectedDownload(
                    '/api/desktop/download-exe',
                    versionInfo.exeFileName || 'Shogirt-ERP-Setup.exe',
                    'exe'
                  )
                }
                className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <MonitorDown className="w-4 h-4 shrink-0" />
                <span>
                  {downloadingItem === 'exe'
                    ? t('Yuklanmoqda...', 'Загрузка...')
                    : t('Tayyor .EXE Yuklab Olish', 'Скачать готовый .EXE')}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={downloadingItem !== null}
              onClick={() =>
                void triggerProtectedDownload(
                  '/api/desktop/download-kit',
                  `Shogirt-ERP-Windows-EXE-v${versionInfo?.version || CLIENT_APP_VERSION}.zip`,
                  'kit'
                )
              }
              className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {downloadingItem === 'kit'
                  ? t('Arxiv tayyorlanmoqda...', 'Сборка архива...')
                  : t('Windows .EXE Toʻplamini Yuklash (.ZIP)', 'Скачать пакет Windows .EXE (.ZIP)')}
              </span>
            </button>
          </div>
        </section>

        {/* Option B: Instant Desktop App Mode + Standalone Windows Launcher */}
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                <h5 className="text-sm font-bold text-white">
                  {t(
                    '1-Bosishda Kompyuter Oynasi (Avto-Yangilanish)',
                    'Установка в 1 клик (Авто-обновление)'
                  )}
                </h5>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Desktop App
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {t(
                "Tizimni brauzer qatorisiz alohida kompyuter dasturi sifatida ish stoli (Рабочий стол) ga o'rnating. Har safar yangi imkoniyat qo'shganimizda dastur o'zi yangilanadi.",
                'Установите ERP на Рабочий стол как самостоятельное приложение без адресной строки браузера. Все новые функции подтягиваются автоматически.'
              )}
            </p>

            <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-3.5 space-y-2 text-xs text-slate-300">
              <div className="flex items-center justify-between">
                <span>{t('Holat:', 'Статус установки:')}</span>
                <span
                  className={`font-semibold ${
                    isInstalled ? 'text-emerald-400' : 'text-slate-200'
                  }`}
                >
                  {isInstalled
                    ? t('Alohida dastur sifatida ochilgan', 'Запущено как отдельное приложение')
                    : isInstallable
                    ? t("O'rnatishga tayyor", 'Готово к установке')
                    : t('Ishga tushirgich orqali ulash mumkin', 'Доступно через лаунчер')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>{t('Yangi funksiyalarni olish:', 'Обновления функций:')}</span>
                <span className="font-mono text-cyan-300">
                  {needRefresh
                    ? t('Yangilanish tayyor!', 'Есть обновление!')
                    : t('Avtomatik', 'Автоматически')}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={() => void install()}
                className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <MonitorDown className="w-4 h-4 shrink-0" />
                <span>
                  {t(
                    'Kompyuterga oʻrnatish (App)',
                    'Установить на компьютер'
                  )}
                </span>
              </button>
            )}

            {!isInstalled && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>{t("iOS / iPad ga o'rnatish", 'Установить на iOS')}</span>
              </button>
            )}

            <button
              type="button"
              disabled={downloadingItem !== null}
              onClick={() => {
                const origin =
                  typeof window !== 'undefined' ? window.location.origin : '';
                void triggerProtectedDownload(
                  `/api/desktop/download-launcher?appUrl=${encodeURIComponent(origin)}`,
                  'Shogirt-ERP-Desktop.bat',
                  'launcher'
                );
              }}
              className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-cyan-500/40 bg-cyan-950/35 hover:bg-cyan-900/50 text-cyan-200 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Terminal className="w-4 h-4 shrink-0" />
              <span>
                {downloadingItem === 'launcher'
                  ? t('Tayyorlanmoqda...', 'Подготовка...')
                  : t(
                      'Windows Ishga Tushirgichni Yuklash (.BAT)',
                      'Скачать ярлык запуска Windows (.BAT)'
                    )}
              </span>
            </button>
          </div>
        </section>
      </div>

      {/* iOS Safari Installation Guide Modal */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-700 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                {t('iPhone / iPad ga oʻrnatish', 'Установка на iPhone / iPad')}
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              1. {t('Safari pastki panelida "Ulashish" (Share) tugmasini bosing.', 'Нажмите кнопку «Поделиться» в панели Safari.')}
              <br />
              2. {t('Pastga surib "Asosiy ekranga qoʻshish" (Add to Home Screen) bandini tanlang.', 'Выберите «На экран Домой».')}
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
            >
              {t('Yopish', 'Закрыть')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
