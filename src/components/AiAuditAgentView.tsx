import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Download,
  Info,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  AppUser,
  AuditLog,
  Customer,
  DefectItem,
  InventoryItem,
  Order,
  PrintTask,
  WarehouseBox,
} from '../types';
import { Language } from '../locales';
import { FactoryLedgerRow, OrderSizeMatrix } from '../lib/ordersSizeStore';
import { getAuthHeaders } from '../lib/authClient';
import {
  AuditDomainModule,
  AuditSeverity,
  AuditTargetTab,
  DeterministicAuditFinding,
  ErpAuditReport,
  collectAndAuditErpSystem,
} from '../lib/erpDataAudit';

interface AiAuditReportPayload {
  overallStatus: 'healthy' | 'attention_needed' | 'critical_risk' | string;
  healthScore: number;
  executiveSummary: string;
  crossModuleInsights: string[];
  aiFindings: Array<{
    severity: AuditSeverity | string;
    module: AuditDomainModule | string;
    title: string;
    description: string;
    affectedRefs: string[];
    recommendation: string;
  }>;
  priorityActionPlan: Array<{
    step: number;
    ownerRole: string;
    action: string;
    impact: string;
  }>;
}

interface AgentChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
}

interface AiAuditAgentViewProps {
  lang: Language;
  orders: Order[];
  ledgerRows: FactoryLedgerRow[];
  sizeMatrices: Record<string, OrderSizeMatrix>;
  inventory: InventoryItem[];
  boxes: WarehouseBox[];
  defects: DefectItem[];
  printTasks: PrintTask[];
  customers: Customer[];
  users: AppUser[];
  auditLogs: AuditLog[];
  onNavigateToTab: (tab: string) => void;
  onSelectOrderByNo?: (orderNo: string) => void;
}

const MODULE_LABELS: Record<AuditDomainModule, { uz: string; ru: string }> = {
  orders: { uz: 'Zakazlar va 7 bosqich', ru: 'Заказы и 7 этапов' },
  size_matrix: { uz: "O'lcham matritsalari", ru: 'Размерные матрицы' },
  nakladnoy: { uz: 'Nakladnoy va QR', ru: 'Накладная и QR' },
  warehouse_audit: { uz: 'Ombor tekshiruvi', ru: 'Проверка склада' },
  inventory: { uz: 'Xom-ashyo va qutilar', ru: 'Сырьё и короба' },
  defects: { uz: 'Brak nazorati', ru: 'Контроль брака' },
  print: { uz: 'Chop etish (Print)', ru: 'Печать' },
  users: { uz: 'Xodimlar va PIN', ru: 'Сотрудники и PIN' },
  customers: { uz: 'Mijozlar bazasi', ru: 'База клиентов' },
  sync: { uz: 'Sheets / Tasks sinxron', ru: 'Синхронизация Sheets/Tasks' },
};

function mapModuleToTargetTab(mod: string): AuditTargetTab {
  switch (mod) {
    case 'orders':
    case 'size_matrix':
    case 'defects':
    case 'print':
      return 'buyurtmalar';
    case 'nakladnoy':
      return 'nakladnoy';
    case 'warehouse_audit':
      return 'ombor_tekshiruvi';
    case 'sync':
      return 'workspace';
    default:
      return 'settings';
  }
}

export default function AiAuditAgentView({
  lang,
  orders,
  ledgerRows,
  sizeMatrices,
  inventory,
  boxes,
  defects,
  printTasks,
  customers,
  users,
  auditLogs,
  onNavigateToTab,
  onSelectOrderByNo,
}: AiAuditAgentViewProps) {
  const isRu = lang === 'ru';
  const t = useCallback((uz: string, ru: string) => (isRu ? ru : uz), [isRu]);

  const [auditReport, setAuditReport] = useState<ErpAuditReport | null>(null);
  const [isScanningLocal, setIsScanningLocal] = useState<boolean>(true);
  const [focusArea, setFocusArea] = useState<string>('all');

  const [aiReport, setAiReport] = useState<AiAuditReportPayload | null>(null);
  const [aiAuditedAt, setAiAuditedAt] = useState<string | null>(null);
  const [isRunningAi, setIsRunningAi] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [severityFilter, setSeverityFilter] = useState<'all' | AuditSeverity>('all');
  const [moduleFilter, setModuleFilter] = useState<'all' | AuditDomainModule>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [chatHistory, setChatHistory] = useState<AgentChatMessage[]>([]);
  const [chatInput, setChatInput] = useState<string>('');
  const [isSendingChat, setIsSendingChat] = useState<boolean>(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const runLocalScan = useCallback(async () => {
    setIsScanningLocal(true);
    try {
      const report = await collectAndAuditErpSystem(
        {
          orders,
          ledgerRows,
          sizeMatrices,
          inventory,
          boxes,
          defects,
          printTasks,
          customers,
          users,
          auditLogs,
        },
        lang
      );
      setAuditReport(report);
    } finally {
      setIsScanningLocal(false);
    }
  }, [
    orders,
    ledgerRows,
    sizeMatrices,
    inventory,
    boxes,
    defects,
    printTasks,
    customers,
    users,
    auditLogs,
    lang,
  ]);

  useEffect(() => {
    void runLocalScan();
  }, [runLocalScan]);

  const buildLocalSmartAuditReport = useCallback(
    (report: ErpAuditReport): AiAuditReportPayload => {
      const crit = report.findings.filter((f) => f.severity === 'critical');
      const warn = report.findings.filter((f) => f.severity === 'warning');
      const stats = report.summaryStats;
      const computedScore = Math.max(0, Math.min(100, 100 - crit.length * 15 - warn.length * 5));
      const status: AiAuditReportPayload['overallStatus'] =
        crit.length > 0
          ? 'critical_risk'
          : warn.length > 0
          ? 'attention_needed'
          : 'healthy';

      const executiveSummary = isRu
        ? `Локальный аудит завершён: проверено ${stats.ledgerRowsCount} позиций заказов, ${stats.packingRowsCount} упаковочных мест, ${stats.waybillsCount} накладных и ${stats.warehouseAuditSkladCount} строк склада. Обнаружено критических проблем: ${crit.length}, предупреждений: ${warn.length}. Индекс целостности данных составляет ${computedScore}/100.`
        : `Lokal aqlli audit yakunlandi: ${stats.ledgerRowsCount} ta buyurtma qatori, ${stats.packingRowsCount} ta qop/tara, ${stats.waybillsCount} ta nakladnoy va ${stats.warehouseAuditSkladCount} ta ombor yozuvi tekshirildi. Jiddiy xatolar: ${crit.length} ta, ogohlantirishlar: ${warn.length} ta. Ma'lumotlar yaxlitligi indeksi: ${computedScore}/100.`;

      const crossModuleInsights: string[] = [];
      if (stats.ledgerRowsCount === 0 && stats.packingRowsCount === 0) {
        crossModuleInsights.push(
          isRu
            ? 'Модули заказов и упаковочного листа пока пусты — внесите заказы для глубокого межмодульного анализа.'
            : "Buyurtmalar va qadoqlash bo'limlari hozircha bo'sh — chuqur tahlil uchun buyurtma kiriting."
        );
      } else {
        crossModuleInsights.push(
          isRu
            ? `Заказы (${stats.distinctOrdersCount}) ↔ Накладные (${stats.waybillsCount}) ↔ Склад (${stats.warehouseAuditSkladCount}): перекрёстная сверка выполнена.`
            : `Buyurtmalar (${stats.distinctOrdersCount}) ↔ Nakladnoy (${stats.waybillsCount}) ↔ Ombor (${stats.warehouseAuditSkladCount}): o'zaro solishtirish bajarildi.`
        );
      }
      if (crit.length > 0) {
        crossModuleInsights.push(
          isRu
            ? `Первоочередное внимание требуется к ${crit.length} критическим расхождениям (см. список ниже).`
            : `Birinchi navbatda ${crit.length} ta jiddiy nomuvofiqlikni bartaraf etish talab etiladi.`
        );
      }

      const aiFindings = report.findings.slice(0, 8).map((f) => ({
        severity: f.severity,
        module: f.module,
        title: f.title,
        description: f.description,
        affectedRefs: f.affectedRefs || [],
        recommendation: isRu
          ? 'Откройте соответствующий раздел и проверьте расхождение.'
          : "Tegishli bo'limga o'tib tafovutni tekshiring.",
      }));

      const priorityActionPlan = (crit.length > 0 ? crit : warn)
        .slice(0, 4)
        .map((f, idx) => ({
          step: idx + 1,
          ownerRole:
            f.module === 'nakladnoy' || f.module === 'warehouse_audit'
              ? isRu
                ? 'Зав. складом'
                : 'Omborchi'
              : isRu
              ? 'Технолог / Админ'
              : 'Texnolog / Admin',
          action: f.title,
          impact: isRu
            ? 'Устранит расхождение в отчётах и накладных.'
            : 'Hisobot va nakladnoy xatolarini bartaraf etadi.',
        }));

      return {
        overallStatus: status,
        healthScore: computedScore,
        executiveSummary,
        crossModuleInsights,
        aiFindings,
        priorityActionPlan,
      };
    },
    [isRu]
  );

  const buildLocalSmartChatAnswer = useCallback(
    (question: string, report: ErpAuditReport): string => {
      const q = question.toLowerCase();
      const stats = report.summaryStats;
      const crit = report.findings.filter((f) => f.severity === 'critical');
      const warn = report.findings.filter((f) => f.severity === 'warning');
      const computedScore = Math.max(0, Math.min(100, 100 - crit.length * 15 - warn.length * 5));

      if (q.includes('брак') || q.includes('brak') || q.includes('xato') || q.includes('ошиб') || q.includes('крит')) {
        const top = [...crit, ...warn].slice(0, 5);
        if (top.length === 0) {
          return isRu
            ? `Критических ошибок или расхождений по браку сейчас не найдено (индекс ${computedScore}/100).`
            : `Hozircha jiddiy xato yoki brak tafovutlari topilmadi (indeks ${computedScore}/100).`;
        }
        return (
          (isRu
            ? `Найдено ${crit.length} критических и ${warn.length} предупреждений:\n`
            : `${crit.length} ta jiddiy xato va ${warn.length} ta ogohlantirish topildi:\n`) +
          top.map((f, i) => `${i + 1}. [${f.module}] ${f.title} — ${f.description}`).join('\n')
        );
      }

      return isRu
        ? `Сводка ERP (локальный аудит): Заказов — ${stats.distinctOrdersCount}, позиций — ${stats.ledgerRowsCount}, тары — ${stats.packingRowsCount}, накладных — ${stats.waybillsCount}, складских строк — ${stats.warehouseAuditSkladCount}. Индекс: ${computedScore}/100 (критических: ${crit.length}, предупреждений: ${warn.length}).`
        : `ERP holati (lokal audit): Buyurtmalar — ${stats.distinctOrdersCount} ta, qatorlar — ${stats.ledgerRowsCount} ta, qoplar — ${stats.packingRowsCount} ta, nakladnoylar — ${stats.waybillsCount} ta, ombor qatorlari — ${stats.warehouseAuditSkladCount} ta. Indeks: ${computedScore}/100 (jiddiy: ${crit.length}, ogohlantirish: ${warn.length}).`;
    },
    [isRu]
  );

  const handleRunDeepAiAudit = async () => {
    setAiError(null);
    setIsRunningAi(true);
    let freshReport: ErpAuditReport | null = null;
    try {
      freshReport = await collectAndAuditErpSystem(
        {
          orders,
          ledgerRows,
          sizeMatrices,
          inventory,
          boxes,
          defects,
          printTasks,
          customers,
          users,
          auditLogs,
        },
        lang
      );
      setAuditReport(freshReport);

      const response = await fetch('/api/ai/audit', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          snapshot: freshReport.compactSnapshot,
          deterministicFindings: freshReport.findings,
          lang,
          focusArea,
        }),
      });

      const rawText = await response.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      // Handle session expiry explicitly
      if (response.status === 401) {
        throw new Error(
          data?.error ||
            t(
              'Sessiya muddati tugagan. Tizimga qayta kiring.',
              'Сессия истекла. Войдите в систему повторно.'
            )
        );
      }

      if (response.ok && data?.success && data?.report) {
        setAiReport(data.report as AiAuditReportPayload);
        setAiAuditedAt(data.auditedAt || new Date().toISOString());
        return;
      }

      // If server returned HTML SPA fallback (HTTP 200 HTML), 404, 503 missing key, or upstream AI error, synthesize local smart audit seamlessly
      const localFallback = buildLocalSmartAuditReport(freshReport);
      setAiReport(localFallback);
      setAiAuditedAt(new Date().toISOString());
      return;
    } catch (err: any) {
      if (freshReport && err?.message && !String(err.message).includes('Sessiya') && !String(err.message).includes('Сессия')) {
        setAiReport(buildLocalSmartAuditReport(freshReport));
        setAiAuditedAt(new Date().toISOString());
        return;
      }
      setAiError(
        err?.message ||
          t(
            'AI Agent bilan bogʻlanib boʻlmadi.',
            'Не удалось связаться с AI-агентом.'
          )
      );
    } finally {
      setIsRunningAi(false);
    }
  };

  const handleSendChatQuestion = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? chatInput).trim();
    if (!q || isSendingChat) return;

    setChatError(null);
    if (!overrideQuestion) setChatInput('');

    const userMsg: AgentChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const nextHistory = [...chatHistory, userMsg];
    setChatHistory(nextHistory);
    setIsSendingChat(true);

    let activeReport: ErpAuditReport | null = auditReport;
    try {
      activeReport =
        auditReport ||
        (await collectAndAuditErpSystem(
          {
            orders,
            ledgerRows,
            sizeMatrices,
            inventory,
            boxes,
            defects,
            printTasks,
            customers,
            users,
            auditLogs,
          },
          lang
        ));

      const response = await fetch('/api/ai/audit-chat', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          question: q,
          history: chatHistory.map(m => ({ role: m.role, text: m.text })),
          snapshot: activeReport.compactSnapshot,
          deterministicFindings: activeReport.findings,
          lang,
        }),
      });

      const rawText = await response.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (response.status === 401) {
        throw new Error(
          data?.error ||
            t(
              'Sessiya muddati tugagan. Tizimga qayta kiring.',
              'Сессия истекла. Войдите в систему повторно.'
            )
        );
      }

      let answerText = '';
      if (response.ok && data?.success && data?.answer) {
        answerText = data.answer;
      } else {
        answerText = buildLocalSmartChatAnswer(q, activeReport);
      }

      const modelMsg: AgentChatMessage = {
        id: `m-${Date.now()}`,
        role: 'model',
        text: answerText || t("Ma'lumot topilmadi.", 'Данные не найдены.'),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setChatHistory(prev => [...prev, modelMsg]);
    } catch (err: any) {
      if (activeReport && !String(err?.message || '').includes('Sessiya') && !String(err?.message || '').includes('Сессия')) {
        const modelMsg: AgentChatMessage = {
          id: `m-${Date.now()}`,
          role: 'model',
          text: buildLocalSmartChatAnswer(q, activeReport),
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
        setChatHistory(prev => [...prev, modelMsg]);
        return;
      }
      setChatError(
        err?.message ||
          t('Savolga javob olishda xatolik.', 'Ошибка при получении ответа.')
      );
    } finally {
      setIsSendingChat(false);
    }
  };

  const handleExportAuditJson = () => {
    if (!auditReport) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      deterministicAudit: auditReport,
      aiAuditReport: aiReport,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shogirt-erp-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleJumpToFinding = (tab: AuditTargetTab, refs: string[]) => {
    if (tab === 'buyurtmalar' && refs.length > 0 && onSelectOrderByNo) {
      const candidate = refs.find(r => /[A-ZА-Я]{2,}-\d+/i.test(r) || r.includes('-'));
      if (candidate) {
        onSelectOrderByNo(candidate);
        return;
      }
    }
    onNavigateToTab(tab);
  };

  const findings = auditReport?.findings || [];
  const criticalCount = findings.filter(f => f.severity === 'critical').length;
  const warningCount = findings.filter(f => f.severity === 'warning').length;
  const infoCount = findings.filter(f => f.severity === 'info').length;

  const filteredFindings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return findings.filter(f => {
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (moduleFilter !== 'all' && f.module !== moduleFilter) return false;
      if (q) {
        const hay = `${f.title} ${f.description} ${f.affectedRefs.join(' ')} ${f.module}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [findings, severityFilter, moduleFilter, searchQuery]);

  const stats = auditReport?.summaryStats;
  const totalCheckedRecords = useMemo(() => {
    if (!auditReport) return 0;
    return auditReport.moduleCoverage.reduce((s, m) => s + m.recordsChecked, 0);
  }, [auditReport]);

  const renderSeverityIndicator = (severity: AuditSeverity | string) => {
    if (severity === 'critical') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400 whitespace-nowrap">
          <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
          <span>{t('Kritik', 'Критично')}</span>
        </span>
      );
    }
    if (severity === 'warning') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400 whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{t('Ogohlantirish', 'Внимание')}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400 whitespace-nowrap">
        <Info className="w-3.5 h-3.5 shrink-0" />
        <span>{t("Ma'lumot", 'Инфо')}</span>
      </span>
    );
  };

  const quickPrompts = [
    t('Qaysi buyurtmalarda xatolik yoki uzilish bor?', 'В каких заказах есть ошибки или сбои?'),
    t('Qadoqlash, brak va otgruzka mosligini tekshir', 'Проверь сверку упаковки, брака и отгрузки'),
    t('Omborda qaysi mahsulot yoki maʼlumot muammoli?', 'Какие проблемы на складе и в остатках?'),
    t('Eng muhim 3 ta tuzatish rejasini tuzib ber', 'Составь 3 главных шага по исправлению'),
  ];

  return (
    <div className="max-w-[1440px] mx-auto space-y-5 text-slate-100">
      {/* Top Inspection Header Bar */}
      <section className="bg-slate-950/85 backdrop-blur-md border border-white/10 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0" />
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white truncate">
              {t('AI Tekshiruv Agenti', 'AI Агент проверки данных')}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>
              {t(
                "Barcha ERP bo'limlari bo'yicha to'liq ma'lumotlar auditi",
                'Полная сверка и аудит данных по всем модулям ERP'
              )}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-300">
              {totalCheckedRecords.toLocaleString()} {t('ta yozuv tekshirildi', 'записей проверено')}
            </span>
            {auditReport && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-400">
                  {new Date(auditReport.generatedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <select
            value={focusArea}
            onChange={(e) => setFocusArea(e.target.value)}
            aria-label={t("Tekshiruv yo'nalishi", 'Область проверки')}
            className="bg-slate-900 border border-white/15 rounded-lg px-3 py-2 text-xs font-medium text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <option value="all">{t("Barcha bo'limlar", 'Все разделы ERP')}</option>
            <option value="orders">{t('Zakazlar va bosqichlar', 'Заказы и этапы')}</option>
            <option value="nakladnoy">{t('Nakladnoy va QR', 'Накладная и QR')}</option>
            <option value="warehouse_audit">{t('Ombor tekshiruvi', 'Проверка склада')}</option>
            <option value="inventory">{t('Xom-ashyo va Brak', 'Сырьё и Брак')}</option>
            <option value="users">{t('Xodimlar va Sinxron', 'Сотрудники и Синхрон.')}</option>
          </select>

          <button
            type="button"
            onClick={() => void runLocalScan()}
            disabled={isScanningLocal}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/15 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanningLocal ? 'animate-spin' : ''}`} />
            <span>{t('Yangilash', 'Обновить')}</span>
          </button>

          <button
            type="button"
            onClick={handleExportAuditJson}
            disabled={!auditReport}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/15 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('JSON yuklash', 'Скачать JSON')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRunDeepAiAudit()}
            disabled={isRunningAi}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <Bot className="w-4 h-4 shrink-0" />
            <span>
              {isRunningAi
                ? t('AI tahlil qilmoqda...', 'AI проверяет...')
                : t('AI Agent Tekshiruvi', 'Запустить AI-аудит')}
            </span>
          </button>
        </div>
      </section>

      {/* KPI Metrics Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-slate-950/85 border border-white/10 rounded-xl p-4">
          <div className="text-xs text-slate-400">{t('Zakazlar / Qatorlar', 'Заказы / Строки')}</div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-white">
            {(stats?.distinctOrdersCount ?? 0).toLocaleString()} / {(stats?.ledgerRowsCount ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            {(stats?.totalQtyOrder ?? 0).toLocaleString()} {t('dona reja', 'шт план')}
          </div>
        </div>

        <div className="bg-slate-950/85 border border-white/10 rounded-xl p-4">
          <div className="text-xs text-slate-400">{t('Nakladnoy va Qoplar', 'Накладная и Тары')}</div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-white">
            {(stats?.packingRowsCount ?? 0).toLocaleString()} / {(stats?.waybillsCount ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            {stats?.blockedPackingCount ?? 0} {t('ta bloklangan', 'заблокировано')}
          </div>
        </div>

        <div className="bg-slate-950/85 border border-white/10 rounded-xl p-4">
          <div className="text-xs text-slate-400">{t('Ombor Tekshiruvi', 'Проверка склада')}</div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-white">
            {(stats?.warehouseAuditSkladCount ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            {stats?.warehouseAuditErrorRows ?? 0} {t('ta xatoli quti', 'коробок с ошибками')}
          </div>
        </div>

        <div className="bg-slate-950/85 border border-white/10 rounded-xl p-4">
          <div className="text-xs text-slate-400">{t('Kritik xatolar', 'Критичные ошибки')}</div>
          <div
            className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${
              criticalCount > 0 ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {criticalCount.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {criticalCount > 0
              ? t('Darhol tuzatish kerak', 'Требуют исправления')
              : t('Kritik xato topilmadi', 'Критичных ошибок нет')}
          </div>
        </div>

        <div className="bg-slate-950/85 border border-white/10 rounded-xl p-4 col-span-2 sm:col-span-1">
          <div className="text-xs text-slate-400">{t('Ogohlantirish va Info', 'Внимание и Инфо')}</div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-amber-300">
            {warningCount.toLocaleString()} <span className="text-slate-500 text-sm">/ {infoCount}</span>
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
            {stats?.lowStockCount ?? 0} {t('ta kam xom-ashyo', 'позиций дефицита')}
          </div>
        </div>
      </section>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (7/12): AI Deep Report + All Findings Table */}
        <div className="lg:col-span-7 space-y-5 min-w-0">
          {/* AI Audit Analysis Panel */}
          {(isRunningAi || aiError || aiReport) && (
            <section className="bg-slate-950/90 border border-white/10 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Bot className="w-4 h-4 text-cyan-400 shrink-0" />
                  <h2 className="text-sm font-bold text-white">
                    {t('AI Chuqur Tahlil Xulosasi', 'Заключение глубокого AI-аудита')}
                  </h2>
                </div>
                {aiAuditedAt && !isRunningAi && (
                  <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                    <span>
                      {aiReport?.overallStatus === 'healthy'
                        ? t('Holat: Barqaror', 'Статус: Норма')
                        : aiReport?.overallStatus === 'critical_risk'
                        ? t('Holat: Yuqori xavf', 'Статус: Критический риск')
                        : t("Holat: E'tibor zarur", 'Статус: Требует внимания')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t('Ball', 'Оценка')}: {aiReport?.healthScore ?? 0}/100
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {new Date(aiAuditedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                )}
              </div>

              {isRunningAi && (
                <div className="space-y-3 py-2" aria-busy="true">
                  <div className="h-4 bg-slate-800/80 rounded w-3/4 animate-pulse" />
                  <div className="h-4 bg-slate-800/80 rounded w-full animate-pulse" />
                  <div className="h-4 bg-slate-800/80 rounded w-5/6 animate-pulse" />
                </div>
              )}

              {aiError && !isRunningAi && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3.5 text-xs text-rose-200 flex items-start gap-2.5">
                  <AlertOctagon className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-semibold text-rose-100">
                      {t('AI Audit bajarilmadi', 'Не удалось выполнить AI-аудит')}
                    </p>
                    <p className="text-rose-200/90">{aiError}</p>
                  </div>
                </div>
              )}

              {aiReport && !isRunningAi && (
                <div className="space-y-4">
                  <p className="text-sm text-slate-200 leading-relaxed">
                    {aiReport.executiveSummary}
                  </p>

                  {aiReport.crossModuleInsights.length > 0 && (
                    <div className="border-t border-white/10 pt-3 space-y-2">
                      <h3 className="text-xs font-semibold text-slate-300">
                        {t("Bo'limlararo bog'liqlik tahlili", 'Межмодульные взаимосвязи')}
                      </h3>
                      <ul className="space-y-1.5 text-xs text-slate-300">
                        {aiReport.crossModuleInsights.map((ins, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="font-mono text-cyan-400 shrink-0">{String(i + 1).padStart(2, '0')}.</span>
                            <span>{ins}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {aiReport.aiFindings.length > 0 && (
                    <div className="border-t border-white/10 pt-3 space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-300">
                        {t('AI aniqlagan asosiy holatlar', 'Ключевые выводы AI-агента')}
                      </h3>
                      <div className="divide-y divide-white/10 border border-white/10 rounded-lg">
                        {aiReport.aiFindings.map((af, idx) => {
                          const tab = mapModuleToTargetTab(af.module);
                          const modLabel =
                            MODULE_LABELS[af.module as AuditDomainModule]?.[isRu ? 'ru' : 'uz'] ||
                            af.module;
                          return (
                            <div key={idx} className="p-3.5 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  {renderSeverityIndicator(af.severity)}
                                  <span aria-hidden="true" className="text-slate-600">·</span>
                                  <span className="text-slate-400">{modLabel}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleJumpToFinding(tab, af.affectedRefs || [])}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <span>{t("Bo'limga o'tish", 'Перейти')}</span>
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <p className="text-sm font-semibold text-white">{af.title}</p>
                              <p className="text-xs text-slate-300 leading-relaxed">{af.description}</p>
                              <p className="text-xs text-emerald-300/90">
                                {t('Tavsiya:', 'Рекомендация:')} {af.recommendation}
                              </p>
                              {af.affectedRefs && af.affectedRefs.length > 0 && (
                                <p className="text-xs font-mono text-slate-400">
                                  {af.affectedRefs.join(' · ')}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {aiReport.priorityActionPlan.length > 0 && (
                    <div className="border-t border-white/10 pt-3 space-y-2">
                      <h3 className="text-xs font-semibold text-slate-300">
                        {t('Ustuvor harakatlar rejasi', 'Приоритетный план действий')}
                      </h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-white/10 text-slate-400">
                              <th className="py-2 pr-3 font-medium">#</th>
                              <th className="py-2 pr-3 font-medium">{t("Mas'ul", 'Ответственный')}</th>
                              <th className="py-2 pr-3 font-medium">{t('Harakat', 'Действие')}</th>
                              <th className="py-2 font-medium">{t('Natija', 'Эффект')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/10">
                            {aiReport.priorityActionPlan.map((step, i) => (
                              <tr key={i} className="hover:bg-white/5">
                                <td className="py-2 pr-3 font-mono tabular-nums text-cyan-300">
                                  {step.step || i + 1}
                                </td>
                                <td className="py-2 pr-3 font-medium text-slate-200 whitespace-nowrap">
                                  {step.ownerRole}
                                </td>
                                <td className="py-2 pr-3 text-slate-300">{step.action}</td>
                                <td className="py-2 text-slate-400">{step.impact}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Deterministic Full-System Inspection Table */}
          <section className="bg-slate-950/90 border border-white/10 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-white">
                  {t('Tizim qoidalari tekshiruvi natijalari', 'Результаты проверки по правилам ERP')}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {t(
                    "Barcha jadval, matritsa, nakladnoy, ombor va foydalanuvchi ma'lumotlari tezkor auditi",
                    'Мгновенная сверка таблиц заказов, матриц, накладных, склада и прав доступа'
                  )}
                </p>
              </div>

              {/* Segmented Severity Filter */}
              <div className="flex items-center gap-1 p-1 bg-slate-900 border border-white/10 rounded-lg shrink-0 overflow-x-auto">
                {(
                  [
                    { id: 'all', label: `${t('Barchasi', 'Все')} (${findings.length})` },
                    { id: 'critical', label: `${t('Kritik', 'Критично')} (${criticalCount})` },
                    { id: 'warning', label: `${t('Ogoh.', 'Вним.')} (${warningCount})` },
                    { id: 'info', label: `${t('Info', 'Инфо')} (${infoCount})` },
                  ] as const
                ).map(btn => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setSeverityFilter(btn.id)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      severityFilter === btn.id
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Search & Module Filter */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t(
                    'Buyurtma №, model, rang yoki xato matni boʻyicha qidirish...',
                    'Поиск по № заказа, модели, цвету или тексту ошибки...'
                  )}
                  className="w-full bg-slate-900 border border-white/15 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                />
              </div>

              <select
                value={moduleFilter}
                onChange={(e) => setModuleFilter(e.target.value as 'all' | AuditDomainModule)}
                className="bg-slate-900 border border-white/15 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <option value="all">{t("Barcha modullar", 'Все модули')}</option>
                {(Object.keys(MODULE_LABELS) as AuditDomainModule[]).map(mod => (
                  <option key={mod} value={mod}>
                    {MODULE_LABELS[mod][isRu ? 'ru' : 'uz']}
                  </option>
                ))}
              </select>
            </div>

            {/* Findings List */}
            {filteredFindings.length === 0 ? (
              <div className="border border-white/10 rounded-lg p-8 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-sm font-semibold text-white">
                  {findings.length === 0
                    ? t("Barcha tekshirilgan ma'lumotlar toza!", 'Все проверенные данные корректны!')
                    : t('Filtr boʻyicha xatolik topilmadi', 'По выбранному фильтру записей нет')}
                </p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  {findings.length === 0
                    ? t(
                        "Hozirgi ma'lumotlarda matematik nomuvofiqlik yoki takrorlanish aniqlanmadi. Chuqur tahlil uchun AI Agent Tekshiruvini ishga tushiring.",
                        'Критических расхождений или дубликатов не найдено. Запустите глубокий AI-аудит для анализа узких мест.'
                      )
                    : t(
                        "Qidiruv matni yoki filtr shartlarini o'zgartirib ko'ring.",
                        'Попробуйте изменить параметры поиска или фильтрации.'
                      )}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/10 border border-white/10 rounded-lg max-h-[620px] overflow-y-auto">
                {filteredFindings.map(item => (
                  <div key={item.id} className="p-3.5 hover:bg-white/[0.03] transition-colors space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {renderSeverityIndicator(item.severity)}
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-slate-400">
                          {MODULE_LABELS[item.module]?.[isRu ? 'ru' : 'uz'] || item.module}
                        </span>
                        {item.metricValue && (
                          <>
                            <span aria-hidden="true" className="text-slate-600">·</span>
                            <span className="font-mono tabular-nums text-slate-200 font-semibold">
                              {item.metricValue}
                            </span>
                          </>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleJumpToFinding(item.targetTab, item.affectedRefs)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <span>{t('Tekshirish', 'Открыть')}</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <p className="text-sm font-semibold text-white">{item.title}</p>
                    <p className="text-xs text-slate-300 leading-relaxed">{item.description}</p>
                    {item.affectedRefs.length > 0 && (
                      <p className="text-xs font-mono text-slate-400">
                        {item.affectedRefs.join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN (5/12): Module Coverage Table + Interactive AI Chat */}
        <div className="lg:col-span-5 space-y-5 min-w-0">
          {/* Module Coverage Matrix */}
          <section className="bg-slate-950/90 border border-white/10 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white">
                {t("Bo'limlar qamrovi", 'Охват разделов ERP')}
              </h2>
              <span className="text-xs text-slate-400 font-mono tabular-nums">
                {auditReport?.moduleCoverage.length ?? 10} {t("bo'lim", 'модулей')}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-2 pr-2 font-medium">{t("Bo'lim", 'Раздел')}</th>
                    <th className="py-2 px-2 text-right font-medium">{t('Yozuv', 'Записи')}</th>
                    <th className="py-2 px-2 text-right font-medium">{t('Kritik', 'Крит.')}</th>
                    <th className="py-2 pl-2 text-right font-medium">{t('Ogoh.', 'Вним.')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {(auditReport?.moduleCoverage || []).map(mc => {
                    const isSelected = moduleFilter === mc.module;
                    return (
                      <tr
                        key={mc.module}
                        onClick={() => setModuleFilter(isSelected ? 'all' : mc.module)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-cyan-500/15' : 'hover:bg-white/5'
                        }`}
                      >
                        <td className="py-2 pr-2 font-medium text-slate-200">
                          {MODULE_LABELS[mc.module]?.[isRu ? 'ru' : 'uz'] || mc.module}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-300">
                          {mc.recordsChecked.toLocaleString()}
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-mono tabular-nums font-semibold ${
                            mc.criticalCount > 0 ? 'text-rose-400' : 'text-slate-500'
                          }`}
                        >
                          {mc.criticalCount}
                        </td>
                        <td
                          className={`py-2 pl-2 text-right font-mono tabular-nums font-semibold ${
                            mc.warningCount > 0 ? 'text-amber-400' : 'text-slate-500'
                          }`}
                        >
                          {mc.warningCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Interactive AI Agent Q&A */}
          <section className="bg-slate-950/90 border border-white/10 rounded-xl p-5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h2 className="text-sm font-bold text-white">
                  {t('AI Agent bilan suhbat', 'Диалог с AI-агентом')}
                </h2>
                <p className="text-xs text-slate-400">
                  {t(
                    "Istalgan buyurtma, qoldiq, brak yoki xatolik bo'yicha savol bering",
                    'Задайте вопрос по любому заказу, остатку, браку или накладной'
                  )}
                </p>
              </div>
              {chatHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setChatHistory([]);
                    setChatError(null);
                  }}
                  title={t('Suhbatni tozalash', 'Очистить чат')}
                  className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-white/5 transition-colors cursor-pointer shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Quick Suggestion Buttons */}
            <div className="flex flex-wrap gap-1.5">
              {quickPrompts.map((qp, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={isSendingChat}
                  onClick={() => void handleSendChatQuestion(qp)}
                  className="text-left text-xs px-2.5 py-1.5 rounded-lg border border-white/10 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                >
                  {qp}
                </button>
              ))}
            </div>

            {/* Conversation History */}
            <div className="border border-white/10 rounded-lg bg-slate-900/60 p-3 min-h-[240px] max-h-[380px] overflow-y-auto space-y-3">
              {chatHistory.length === 0 ? (
                <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center px-4 space-y-2">
                  <Bot className="w-7 h-7 text-cyan-400/80" />
                  <p className="text-xs text-slate-400 max-w-xs">
                    {t(
                      "AI Agent joriy ERP ma'lumotlarini ko'rib turibdi. Yuqoridagi tezkor savollardan birini bosing yoki o'z savolingizni yozing.",
                      'AI-агент видит актуальный срез ERP. Нажмите на быстрый вопрос выше или введите свой запрос.'
                    )}
                  </p>
                </div>
              ) : (
                chatHistory.map(msg => (
                  <div
                    key={msg.id}
                    className={`rounded-lg p-3 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-cyan-950/50 border border-cyan-500/30 text-slate-100 ml-6'
                        : 'bg-slate-950/90 border border-white/10 text-slate-200 mr-4'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 mb-1">
                      <span className="font-semibold text-slate-300">
                        {msg.role === 'user' ? t('Siz', 'Вы') : 'AI Agent'}
                      </span>
                      <span className="font-mono tabular-nums">{msg.timestamp}</span>
                    </div>
                    <div className="whitespace-pre-wrap">{msg.text}</div>
                  </div>
                ))
              )}

              {isSendingChat && (
                <div className="rounded-lg p-3 bg-slate-950/90 border border-white/10 mr-4 space-y-2">
                  <div className="h-3 bg-slate-800 rounded w-1/3 animate-pulse" />
                  <div className="h-3 bg-slate-800 rounded w-5/6 animate-pulse" />
                </div>
              )}
            </div>

            {chatError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-2.5 text-xs text-rose-200">
                {chatError}
              </div>
            )}

            {/* Chat Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendChatQuestion();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={t('Savolingizni yozing...', 'Введите вопрос по данным ERP...')}
                className="flex-1 bg-slate-900 border border-white/15 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              />
              <button
                type="submit"
                disabled={isSendingChat || !chatInput.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t('Yuborish', 'Отправить')}</span>
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
