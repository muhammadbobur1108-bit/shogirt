import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  FilePlus,
  FileSpreadsheet,
  Layers,
  Link2,
  RefreshCw,
  Search,
  ShoppingBag,
  Square,
  Table2,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import { Language } from '../locales';
import { FactoryLedgerRow, loadOrdersAndMatrices } from '../lib/ordersSizeStore';
import GoogleSheetsStageImport from './GoogleSheetsStageImport';
import {
  DriveSpreadsheetSummary,
  ERP_FIELD_LABELS,
  ERP_STAGE_DEFINITIONS,
  ErpColumnMapping,
  ErpSheetFieldKey,
  ErpStageKey,
  GoogleSpreadsheetMetadata,
  SheetImportMode,
  analyzeSheetHeaders,
  clearLinkedSheetSource,
  createErpOrdersTemplateSheet,
  deleteGoogleSpreadsheet,
  deleteGoogleSpreadsheetsBulk,
  detectStageFromTabTitle,
  exportErpOrdersToSheetTab,
  extractSpreadsheetId,
  fetchCsvValuesFromUrl,
  formatA1Range,
  getErpStageDefinition,
  getGoogleSheetWebUrl,
  getSpreadsheetMetadata,
  getSpreadsheetValues,
  importSheetRowsIntoErpStore,
  isCsvSourceUrl,
  listGoogleSpreadsheets,
  loadCreatedSpreadsheetIds,
  loadLinkedSheetSource,
  parseSheetRowsToErpOrders,
  pullAllStageTabsFromSpreadsheet,
  saveLinkedSheetSource,
  unregisterDeletedSpreadsheetIds,
} from '../services/googleSheetsService';

export interface SheetsPendingConfirmRequest {
  title: string;
  description: string;
  previewText?: string;
  confirmLabel: string;
  variant: 'primary' | 'danger';
  execute: (token: string) => Promise<void>;
}

interface GoogleSheetsErpSyncPanelProps {
  accessToken: string;
  lang: Language;
  ledgerRows: FactoryLedgerRow[];
  onRequestConfirm: (req: SheetsPendingConfirmRequest) => void;
  onShowNotice: (type: 'success' | 'error', text: string) => void;
  onUnauthorized: () => void;
  onNavigateToOrders?: () => void;
}

const MAPPING_FIELD_ORDER: ErpSheetFieldKey[] = [
  'orderNo',
  'brand',
  'model',
  'color',
  'colorCode',
  'rost',
  'month',
  'qtyOrder',
  'qtyCut',
  'qtyDistribution',
  'qtySewing',
  'qtyPackaging',
  'qtyDefect',
  'qtyShipped',
  'notes',
];

export default function GoogleSheetsErpSyncPanel({
  accessToken,
  lang,
  ledgerRows,
  onRequestConfirm,
  onShowNotice,
  onUnauthorized,
  onNavigateToOrders,
}: GoogleSheetsErpSyncPanelProps) {
  const isUz = lang === 'uz';

  // Drive spreadsheets list & URL input
  const [spreadsheets, setSpreadsheets] = useState<DriveSpreadsheetSummary[]>([]);
  const [sheetsLoading, setSheetsLoading] = useState<boolean>(false);
  const [sheetsError, setSheetsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sheetUrlOrIdInput, setSheetUrlOrIdInput] = useState<string>('');
  const [selectedSheetIds, setSelectedSheetIds] = useState<Set<string>>(() => new Set());
  const [driveFilter, setDriveFilter] = useState<'all' | 'created'>('all');
  const [createdSheetIds, setCreatedSheetIds] = useState<string[]>(() =>
    loadCreatedSpreadsheetIds()
  );

  // Selected spreadsheet & sheet tab metadata
  const [selectedMeta, setSelectedMeta] = useState<GoogleSpreadsheetMetadata | null>(null);
  const [selectedTabTitle, setSelectedTabTitle] = useState<string>('');
  const [valuesLoading, setValuesLoading] = useState<boolean>(false);
  const [rawValues, setRawValues] = useState<any[][]>([]);

  // Mapping, stage selector, header row & import controls
  const [panelMode, setPanelMode] = useState<'workbench' | 'stage_import'>('workbench');
  const [activeStage, setActiveStage] = useState<ErpStageKey>('all');
  const [headerRowIndex, setHeaderRowIndex] = useState<number>(0);
  const [manualMappingOverrides, setManualMappingOverrides] = useState<ErpColumnMapping>({});
  const [importMode, setImportMode] = useState<SheetImportMode>('upsert');
  const [lastImportMessage, setLastImportMessage] = useState<string | null>(null);

  // New template spreadsheet modal
  const [showNewSheetModal, setShowNewSheetModal] = useState<boolean>(false);
  const [newSheetTitle, setNewSheetTitle] = useState<string>(() =>
    isUz ? 'Tex ERP Buyurtmalar Jadvali' : 'Tex ERP Заказы Таблица'
  );
  const [templateMode, setTemplateMode] = useState<'multi_stage' | ErpStageKey>('multi_stage');
  const [newSheetIncludeExisting, setNewSheetIncludeExisting] = useState<boolean>(
    ledgerRows.length > 0
  );

  const createdSheetIdSet = useMemo(() => new Set(createdSheetIds), [createdSheetIds]);

  const filteredSpreadsheets = useMemo(() => {
    if (driveFilter === 'created') {
      return spreadsheets.filter((sp) => createdSheetIdSet.has(sp.id));
    }
    return spreadsheets;
  }, [spreadsheets, driveFilter, createdSheetIdSet]);

  const createdCountInDrive = useMemo(
    () => spreadsheets.filter((sp) => createdSheetIdSet.has(sp.id)).length,
    [spreadsheets, createdSheetIdSet]
  );

  const loadDriveSpreadsheets = useCallback(
    async (query?: string) => {
      if (!accessToken) return;
      setSheetsLoading(true);
      setSheetsError(null);
      try {
        const list = await listGoogleSpreadsheets(accessToken, query);
        setSpreadsheets(list);
      } catch (err: any) {
        if (err?.isUnauthorized) {
          onUnauthorized();
        } else {
          setSheetsError(
            err?.message ||
              (isUz
                ? 'Google Sheets jadvallarini yuklashda xatolik.'
                : 'Ошибка загрузки списка таблиц Google Sheets.')
          );
        }
      } finally {
        setSheetsLoading(false);
      }
    },
    [accessToken, isUz, onUnauthorized]
  );

  useEffect(() => {
    void loadDriveSpreadsheets(searchQuery);
  }, [loadDriveSpreadsheets]);

  const loadSheetValuesForTab = useCallback(
    async (spreadsheetId: string, tabTitle: string) => {
      if (!accessToken || !spreadsheetId || !tabTitle) return;
      setValuesLoading(true);
      setSheetsError(null);
      try {
        const rows = await getSpreadsheetValues(
          accessToken,
          spreadsheetId,
          formatA1Range(tabTitle, 'A1:AZ500')
        );
        const detectedStage = detectStageFromTabTitle(tabTitle);
        setActiveStage(detectedStage);
        setRawValues(rows);
        const analysis = analyzeSheetHeaders(rows, undefined, detectedStage);
        setHeaderRowIndex(analysis.headerRowIndex);
        setManualMappingOverrides({});
        setLastImportMessage(null);
      } catch (err: any) {
        if (err?.isUnauthorized) {
          onUnauthorized();
        } else {
          setSheetsError(
            err?.message ||
              (isUz
                ? 'Jadval varag‘ini o‘qishda xatolik.'
                : 'Ошибка чтения листа таблицы.')
          );
        }
      } finally {
        setValuesLoading(false);
      }
    },
    [accessToken, isUz, onUnauthorized]
  );

  const openSpreadsheetById = useCallback(
    async (rawInput: string, preferredTab?: string) => {
      const trimmedInput = (rawInput || '').trim();
      if (!trimmedInput) {
        onShowNotice(
          'error',
          isUz
            ? 'Google Sheet havolasi, ID yoki CSV havolasini kiriting.'
            : 'Укажите ссылку, ID Google Sheet или CSV URL.'
        );
        return;
      }

      if (isCsvSourceUrl(trimmedInput)) {
        setValuesLoading(true);
        setSheetsError(null);
        try {
          const rows = await fetchCsvValuesFromUrl(trimmedInput);
          const csvMeta: GoogleSpreadsheetMetadata = {
            spreadsheetId: trimmedInput,
            spreadsheetUrl: trimmedInput,
            properties: { title: 'Published CSV Sheet' },
            sheets: [{ properties: { sheetId: 0, title: 'CSV', index: 0 } }],
          };
          setSelectedMeta(csvMeta);
          setSelectedTabTitle('CSV');
          setActiveStage('all');
          setSheetUrlOrIdInput(trimmedInput);
          setRawValues(rows);
          const analysis = analyzeSheetHeaders(rows, undefined, 'all');
          setHeaderRowIndex(analysis.headerRowIndex);
          setManualMappingOverrides({});
          setLastImportMessage(null);
          saveLinkedSheetSource({
            sourceType: 'csv',
            csvUrl: trimmedInput,
            spreadsheetTitle: 'Published CSV Sheet',
            sheetTitle: 'CSV',
          });
        } catch (err: any) {
          setSheetsError(
            err?.message ||
              (isUz ? 'CSV havolasini o‘qib bo‘lmadi.' : 'Не удалось загрузить CSV по ссылке.')
          );
        } finally {
          setValuesLoading(false);
        }
        return;
      }

      const spreadsheetId = extractSpreadsheetId(trimmedInput);
      if (!spreadsheetId) {
        onShowNotice(
          'error',
          isUz
            ? 'Google Sheet havolasi yoki ID kiriting.'
            : 'Укажите ссылку или ID таблицы Google Sheets.'
        );
        return;
      }

      setValuesLoading(true);
      setSheetsError(null);
      try {
        const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
        setSelectedMeta(meta);
        setSheetUrlOrIdInput(spreadsheetId);
        const matchingTab =
          (preferredTab
            ? meta.sheets?.find((s) => s.properties.title === preferredTab)
            : undefined) || meta.sheets?.[0];
        const firstTab = matchingTab?.properties?.title || '';
        setSelectedTabTitle(firstTab);
        saveLinkedSheetSource({
          sourceType: 'sheet',
          spreadsheetId: meta.spreadsheetId,
          spreadsheetTitle: meta.properties.title,
          sheetTitle: firstTab,
        });
        if (firstTab) {
          await loadSheetValuesForTab(meta.spreadsheetId, firstTab);
        } else {
          setRawValues([]);
        }
      } catch (err: any) {
        if (err?.isUnauthorized) {
          onUnauthorized();
        } else {
          setSheetsError(
            err?.message ||
              (isUz
                ? 'Jadvalni ochib bo‘lmadi. Havola va ruxsatni tekshiring.'
                : 'Не удалось открыть таблицу. Проверьте ссылку и доступ.')
          );
        }
      } finally {
        setValuesLoading(false);
      }
    },
    [accessToken, isUz, loadSheetValuesForTab, onShowNotice, onUnauthorized]
  );

  // Restore last linked spreadsheet or CSV source on mount
  useEffect(() => {
    const linked = loadLinkedSheetSource();
    if (!linked || selectedMeta) return;
    if (linked.sourceType === 'csv' && linked.csvUrl) {
      void openSpreadsheetById(linked.csvUrl);
    } else if (linked.spreadsheetId && accessToken) {
      void openSpreadsheetById(linked.spreadsheetId, linked.sheetTitle);
    }
  }, [accessToken]);

  const headerAnalysis = useMemo(
    () => analyzeSheetHeaders(rawValues, headerRowIndex, activeStage),
    [rawValues, headerRowIndex, activeStage]
  );

  const effectiveMapping: ErpColumnMapping = useMemo(
    () => ({
      ...headerAnalysis.mapping,
      ...manualMappingOverrides,
    }),
    [headerAnalysis.mapping, manualMappingOverrides]
  );

  const parsedRows = useMemo(
    () =>
      parseSheetRowsToErpOrders({
        values: rawValues,
        headerRowIndex: headerAnalysis.headerRowIndex,
        mapping: effectiveMapping,
        sizeColumns: headerAnalysis.sizeColumns,
        existingRows: ledgerRows,
        lang,
        targetStage: activeStage,
        mappedFields: headerAnalysis.mappedFields,
      }),
    [
      rawValues,
      headerAnalysis.headerRowIndex,
      headerAnalysis.sizeColumns,
      headerAnalysis.mappedFields,
      effectiveMapping,
      ledgerRows,
      lang,
      activeStage,
    ]
  );

  const stats = useMemo(() => {
    let createCount = 0;
    let updateCount = 0;
    let invalidCount = 0;
    for (const r of parsedRows) {
      if (r.action === 'create') createCount++;
      else if (r.action === 'update') updateCount++;
      else invalidCount++;
    }
    return { createCount, updateCount, invalidCount, validCount: createCount + updateCount };
  }, [parsedRows]);

  const cleanupAfterDeletion = useCallback(
    async (deletedIds: string[]) => {
      if (deletedIds.length === 0) return;
      unregisterDeletedSpreadsheetIds(deletedIds);
      setCreatedSheetIds(loadCreatedSpreadsheetIds());
      const removedSet = new Set(deletedIds);
      setSelectedSheetIds((prev) => {
        const next = new Set(prev);
        deletedIds.forEach((id) => next.delete(id));
        return next;
      });
      if (selectedMeta && removedSet.has(selectedMeta.spreadsheetId)) {
        setSelectedMeta(null);
        setSelectedTabTitle('');
        setRawValues([]);
        setSheetUrlOrIdInput('');
        setLastImportMessage(null);
        clearLinkedSheetSource();
      }
      await loadDriveSpreadsheets(searchQuery);
    },
    [loadDriveSpreadsheets, searchQuery, selectedMeta]
  );

  const toggleSelectSpreadsheet = (spreadsheetId: string) => {
    setSelectedSheetIds((prev) => {
      const next = new Set(prev);
      if (next.has(spreadsheetId)) next.delete(spreadsheetId);
      else next.add(spreadsheetId);
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    const visibleIds = filteredSpreadsheets.map((s) => s.id);
    if (visibleIds.length === 0) return;
    const allSelected = visibleIds.every((id) => selectedSheetIds.has(id));
    setSelectedSheetIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleRequestDeleteSingleSheet = (sp: DriveSpreadsheetSummary) => {
    onRequestConfirm({
      title: isUz ? 'Google Sheet faylini o‘chirish?' : 'Удалить таблицу Google Sheet?',
      description: isUz
        ? `"${sp.name}" fayli Google Drive dan o‘chiriladi (yoki savatga o‘tkaziladi).`
        : `Файл «${sp.name}» будет удалён (или перемещён в корзину) в Google Drive.`,
      previewText: `ID: ${sp.id}`,
      confirmLabel: isUz ? 'Faylni o‘chirish' : 'Удалить файл',
      variant: 'danger',
      execute: async (token) => {
        await deleteGoogleSpreadsheet(token, sp.id);
        await cleanupAfterDeletion([sp.id]);
        onShowNotice(
          'success',
          isUz
            ? `"${sp.name}" fayli o‘chirildi.`
            : `Таблица «${sp.name}» удалена.`
        );
      },
    });
  };

  const handleRequestBulkDeleteSheets = (
    targets: DriveSpreadsheetSummary[],
    scopeLabel: string
  ) => {
    if (targets.length === 0) {
      onShowNotice(
        'error',
        isUz
          ? 'O‘chirish uchun jadval topilmadi.'
          : 'Нет таблиц для удаления.'
      );
      return;
    }

    const previewLines = [
      ...targets.slice(0, 12).map((t, idx) => `${idx + 1}. ${t.name}`),
      ...(targets.length > 12
        ? [
            isUz
              ? `...va yana ${targets.length - 12} ta fayl`
              : `...и ещё ${targets.length - 12} файлов`,
          ]
        : []),
    ].join('\n');

    onRequestConfirm({
      title: isUz
        ? `${targets.length} ta Google Sheet faylini birdaniga o‘chirish?`
        : `Удалить сразу ${targets.length} таблиц Google Sheets?`,
      description: isUz
        ? `${scopeLabel}: jami ${targets.length} ta jadval Google Drive dan o‘chiriladi. Ushbu amalni tasdiqlaysizmi?`
        : `${scopeLabel}: всего ${targets.length} файлов будут удалены из Google Drive. Подтвердить действие?`,
      previewText: previewLines,
      confirmLabel: isUz
        ? `Barchasini o‘chirish (${targets.length})`
        : `Удалить все (${targets.length})`,
      variant: 'danger',
      execute: async (token) => {
        const res = await deleteGoogleSpreadsheetsBulk(
          token,
          targets.map((t) => t.id)
        );
        await cleanupAfterDeletion(res.deletedIds);
        if (res.failed.length > 0 && res.deletedIds.length === 0) {
          throw new Error(res.failed[0].error);
        }
        onShowNotice(
          res.failed.length > 0 ? 'error' : 'success',
          isUz
            ? `${res.deletedIds.length} ta Google Sheet o‘chirildi${
                res.failed.length > 0 ? `, ${res.failed.length} ta faylda ruxsat xatosi.` : '.'
              }`
            : `Удалено таблиц: ${res.deletedIds.length}${
                res.failed.length > 0 ? `, ошибок доступа: ${res.failed.length}.` : '.'
              }`
        );
      },
    });
  };

  const handleCreateTemplateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSheetTitle.trim();
    if (!title) return;

    const exportSource = newSheetIncludeExisting ? ledgerRows : [];
    const { matrices } = loadOrdersAndMatrices();
    const stageLabel =
      templateMode === 'multi_stage'
        ? isUz
          ? 'Barcha 7 bosqich alohida varaqda (Umumiy + Buyurtma → Otgruzka)'
          : 'Все 7 этапов отдельными листами (Общий + Заказ → Отгрузка)'
        : isUz
          ? getErpStageDefinition(templateMode).labelUz
          : getErpStageDefinition(templateMode).labelRu;

    const previewLines = [
      `${isUz ? 'Shablon turi' : 'Тип шаблона'}: ${stageLabel}`,
      exportSource.length > 0
        ? `${exportSource.length} ${isUz ? 'ta joriy buyurtma qatori yoziladi' : 'текущих строк заказов будет записано'}`
        : isUz
          ? 'Tayyor ustunlar va 1 ta namuna qator bilan yaratiladi'
          : 'Будет создана таблица с готовыми колонками и 1 примером строки',
    ].join('\n');

    onRequestConfirm({
      title: isUz ? 'Yangi Google Sheet shablonini yaratish?' : 'Создать шаблон Google Sheet?',
      description: isUz
        ? `Google Drive da "${title}" nomli yangi Google Sheets jadvali yaratiladi.`
        : `В Google Drive будет создана новая таблица Google Sheets "${title}".`,
      previewText: previewLines,
      confirmLabel: isUz ? 'Jadval yaratish' : 'Создать таблицу',
      variant: 'primary',
      execute: async (token) => {
        const created = await createErpOrdersTemplateSheet(token, {
          title,
          templateMode,
          ledgerRows: exportSource,
          matrices,
          lang,
        });
        setShowNewSheetModal(false);
        setCreatedSheetIds(loadCreatedSpreadsheetIds());
        setSelectedMeta(created.metadata);
        const tabTitle = created.metadata.sheets?.[0]?.properties?.title || 'ERP Umumiy';
        setSelectedTabTitle(tabTitle);
        setSheetUrlOrIdInput(created.metadata.spreadsheetId);
        saveLinkedSheetSource({
          sourceType: 'sheet',
          spreadsheetId: created.metadata.spreadsheetId,
          spreadsheetTitle: created.metadata.properties.title,
          sheetTitle: tabTitle,
        });
        await loadDriveSpreadsheets(searchQuery);
        await loadSheetValuesForTab(created.metadata.spreadsheetId, tabTitle);
        onShowNotice(
          'success',
          isUz
            ? `Google Sheet "${created.metadata.properties.title}" yaratildi.`
            : `Таблица Google Sheet «${created.metadata.properties.title}» создана.`
        );
      },
    });
  };

  const handleRequestExportToSelectedSheet = () => {
    if (!selectedMeta || !selectedTabTitle) return;
    if (ledgerRows.length === 0) {
      onShowNotice(
        'error',
        isUz
          ? 'ERP tizimida eksport qilish uchun buyurtmalar yo‘q.'
          : 'В ERP пока нет заказов для выгрузки в таблицу.'
      );
      return;
    }

    const stageDef = getErpStageDefinition(activeStage);
    const { matrices } = loadOrdersAndMatrices();

    onRequestConfirm({
      title: isUz
        ? 'ERP ma’lumotlarini Google Sheet ga yozish?'
        : 'Выгрузить данные ERP в Google Sheet?',
      description: isUz
        ? `"${selectedMeta.properties.title}" → "${selectedTabTitle}" varag‘i [${stageDef.labelUz}] formatida ${ledgerRows.length} ta qator bilan yangilanadi.`
        : `Лист «${selectedTabTitle}» таблицы «${selectedMeta.properties.title}» будет перезаписан (${ledgerRows.length} строк, формат: ${stageDef.labelRu}).`,
      previewText: ledgerRows
        .slice(0, 6)
        .map((r) => `${r.orderNo} • ${r.brand || '—'} • ${r.model} (${r.qtyOrder})`)
        .join('\n'),
      confirmLabel: isUz ? 'Sheet ga yuklash' : 'Выгрузить в Sheet',
      variant: 'danger',
      execute: async (token) => {
        const res = await exportErpOrdersToSheetTab(token, {
          spreadsheetId: selectedMeta.spreadsheetId,
          sheetTitle: selectedTabTitle,
          ledgerRows,
          stage: activeStage,
          matrices,
          lang,
        });
        await loadSheetValuesForTab(selectedMeta.spreadsheetId, selectedTabTitle);
        onShowNotice(
          'success',
          isUz
            ? `${res.rowCountWritten} ta qator [${stageDef.labelUz}] varag‘iga yuklandi.`
            : `Выгружено строк (${stageDef.labelRu}): ${res.rowCountWritten}.`
        );
      },
    });
  };

  const handleRequestPullIntoErp = () => {
    if (stats.validCount === 0) {
      onShowNotice(
        'error',
        isUz
          ? 'Import qilish uchun kamida bitta Zakaz№ li qator kerak.'
          : 'Для импорта нужна хотя бы одна строка с заполненным Заказ№.'
      );
      return;
    }

    const stageDef = getErpStageDefinition(activeStage);
    const modeLabel =
      importMode === 'upsert'
        ? isUz
          ? 'Birlashtirish (yangilar qo‘shiladi, mavjudlari yangilanadi)'
          : 'Объединить (новые добавятся, существующие обновятся)'
        : importMode === 'append_new'
          ? isUz
            ? 'Faqat yangilarini qo‘shish'
            : 'Добавить только новые строки'
          : isUz
            ? 'Joriy barcha zakazlarni almashtirish'
            : 'Заменить все текущие заказы ERP';

    onRequestConfirm({
      title: isUz
        ? `Google Sheets [${stageDef.labelUz}] ma’lumotlarini ERP ga yuklash?`
        : `Импортировать этап «${stageDef.labelRu}» в ERP?`,
      description: isUz
        ? `Bosqich: ${stageDef.labelUz}. Rejim: ${modeLabel}. Yangi: ${stats.createCount}, Yangilanadigan: ${stats.updateCount}${stats.invalidCount > 0 ? `, O‘tkazib yuboriladi: ${stats.invalidCount}` : ''}.`
        : `Этап: ${stageDef.labelRu}. Режим: ${modeLabel}. Новых: ${stats.createCount}, Обновится: ${stats.updateCount}${stats.invalidCount > 0 ? `, Пропущено: ${stats.invalidCount}` : ''}.`,
      previewText: parsedRows
        .filter((r) => r.action !== 'invalid')
        .slice(0, 8)
        .map((r) => {
          const stageQty = stageDef.qtyField
            ? Number((r.row as unknown as Record<string, unknown>)[stageDef.qtyField]) || 0
            : r.row.qtyOrder;
          return `[${r.action === 'update' ? 'UPD' : 'NEW'}] ${r.row.orderNo} • ${r.row.model || '—'} • ${r.row.color} | ${stageDef.qtyField ? stageDef.labelUz : 'Zakaz'}: ${stageQty}`;
        })
        .join('\n'),
      confirmLabel: isUz ? 'ERP ga yuklash' : 'Импортировать в ERP',
      variant: importMode === 'replace_all' ? 'danger' : 'primary',
      execute: async () => {
        const summary = importSheetRowsIntoErpStore(parsedRows, importMode, activeStage);
        const msg = isUz
          ? `[${stageDef.labelUz}] importi yakunlandi: +${summary.createdCount} yangi, ${summary.updatedCount} yangilandi (jami ${summary.totalRowsAfter} qator).`
          : `Импорт этапа «${stageDef.labelRu}» завершён: +${summary.createdCount} новых, ${summary.updatedCount} обновлено (всего строк: ${summary.totalRowsAfter}).`;
        setLastImportMessage(msg);
        onShowNotice('success', msg);
      },
    });
  };

  const handleRequestPullAllStageTabs = () => {
    if (!selectedMeta || selectedMeta.sheets.length <= 1) return;

    const previewLines = selectedMeta.sheets
      .map((s) => {
        const st = detectStageFromTabTitle(s.properties.title);
        const def = getErpStageDefinition(st);
        return `• ${s.properties.title} → ${isUz ? def.labelUz : def.labelRu}`;
      })
      .join('\n');

    onRequestConfirm({
      title: isUz
        ? 'Barcha bosqich varaqlarini ketma-ket ERP ga yuklash?'
        : 'Импортировать все листы этапов в ERP?',
      description: isUz
        ? `"${selectedMeta.properties.title}" jadvalidagi barcha bosqich varaqlari (Buyurtma → Bichuv → Taqsimot → Tikuv → Qadoqlash → Brak → Otgruzka) avtomatik o‘qilib ERP ga birlashtiriladi.`
        : `Все листы этапов из «${selectedMeta.properties.title}» (Заказ → Крой → Раздача → Пошив → Упаковка → Брак → Отгрузка) будут последовательно импортированы в ERP.`,
      previewText: previewLines,
      confirmLabel: isUz
        ? `Barcha varaqlarni yuklash (${selectedMeta.sheets.length})`
        : `Импортировать все листы (${selectedMeta.sheets.length})`,
      variant: 'primary',
      execute: async (token) => {
        const res = await pullAllStageTabsFromSpreadsheet(token, {
          spreadsheetId: selectedMeta.spreadsheetId,
          mode: importMode,
          lang,
        });
        const msg = isUz
          ? `${res.tabsProcessed.length} ta bosqich varag‘idan yuklandi: +${res.totalCreated} yangi, ${res.totalUpdated} yangilandi (jami ${res.totalRowsAfter} qator).`
          : `Импортировано листов: ${res.tabsProcessed.length} (+${res.totalCreated} новых, ${res.totalUpdated} обновлено, всего строк: ${res.totalRowsAfter}).`;
        setLastImportMessage(msg);
        onShowNotice('success', msg);
        if (selectedTabTitle) {
          await loadSheetValuesForTab(selectedMeta.spreadsheetId, selectedTabTitle);
        }
      },
    });
  };

  return (
    <div className="space-y-4">
      {/* Top Action Strip: URL Quick Open + Create Template */}
      <div className="bg-slate-900/85 border border-emerald-500/30 rounded-2xl p-4 backdrop-blur-md flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            <h3 className="text-xs sm:text-sm font-black text-white">
              {isUz
                ? 'Google Sheets → Tex ERP ma’lumot tortish markazi'
                : 'Google Sheets → Импорт данных в Tex ERP'}
            </h3>
          </div>
          <p className="text-[11px] text-slate-400">
            {isUz
              ? 'Google Sheets jadvaliga zakazlarni kiriting (yoki tayyor shablon yarating), varaqni tanlang va ERP tizimiga bir tugma bilan tortib oling.'
              : 'Заполните заказы в Google Sheets (или создайте шаблон), выберите лист и импортируйте строки напрямую в Tex ERP.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-950 border border-white/15 rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => setPanelMode('workbench')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                panelMode === 'workbench'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {isUz ? 'Jadval va shablonlar' : 'Таблицы и шаблоны'}
            </button>
            <button
              type="button"
              onClick={() => setPanelMode('stage_import')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                panelMode === 'stage_import'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {isUz ? 'Google Sheets Import (7 bosqich)' : 'Google Sheets Import (7 этапов)'}
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void openSpreadsheetById(sheetUrlOrIdInput);
            }}
            className="flex items-center gap-1.5"
          >
            <div className="relative">
              <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={sheetUrlOrIdInput}
                onChange={(e) => setSheetUrlOrIdInput(e.target.value)}
                placeholder={
                  isUz
                    ? 'Google Sheet havolasi yoki ID...'
                    : 'Ссылка или ID Google Sheet...'
                }
                className="w-56 sm:w-72 bg-slate-950 border border-white/15 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-bold text-white cursor-pointer"
            >
              {isUz ? 'Ochish' : 'Открыть'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => {
              setNewSheetTitle(
                isUz ? 'Tex ERP Buyurtmalar Jadvali' : 'Tex ERP Заказы Таблица'
              );
              setNewSheetIncludeExisting(ledgerRows.length > 0);
              setShowNewSheetModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
          >
            <FilePlus className="w-3.5 h-3.5" />
            <span>
              {isUz ? 'ERP Shablon Sheet yaratish' : 'Создать шаблон Google Sheet'}
            </span>
          </button>
        </div>
      </div>

      {sheetsError && (
        <div className="bg-rose-950/70 border border-rose-500/40 text-rose-200 rounded-2xl px-4 py-3 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{sheetsError}</span>
        </div>
      )}

      {lastImportMessage && (
        <div className="bg-emerald-950/70 border border-emerald-500/40 text-emerald-200 rounded-2xl px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="font-semibold">{lastImportMessage}</span>
          </div>
          {onNavigateToOrders && (
            <button
              type="button"
              onClick={onNavigateToOrders}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>
                {isUz ? 'Zakazlar bo‘limida ko‘rish' : 'Открыть раздел Заказы'}
              </span>
            </button>
          )}
        </div>
      )}

      {panelMode === 'stage_import' ? (
        <GoogleSheetsStageImport
          lang={lang}
          accessToken={accessToken}
          onShowNotice={onShowNotice}
          onSyncCompleted={(report) => {
            if (report.hasChanges) {
              setLastImportMessage(
                isUz
                  ? `Bosqichma-bosqich import yakunlandi: +${report.totalCreated} yangi, ${report.totalUpdated} yangilandi (jami ${report.totalRowsAfter} qator).`
                  : `Импорт по этапам завершён: +${report.totalCreated} новых, ${report.totalUpdated} обновлено (всего строк: ${report.totalRowsAfter}).`
              );
            }
          }}
        />
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Google Drive Spreadsheets List */}
        <div className="lg:col-span-4 bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-300">
              {isUz ? 'Google Drive jadvallari' : 'Таблицы Google Sheets'}
            </h4>
            <div className="flex items-center gap-1.5">
              {filteredSpreadsheets.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    handleRequestBulkDeleteSheets(
                      filteredSpreadsheets,
                      driveFilter === 'created'
                        ? isUz
                          ? 'ERP yaratgan fayllar'
                          : 'Файлы, созданные в ERP'
                        : isUz
                          ? 'Barcha Google Sheets fayllari'
                          : 'Все файлы Google Sheets'
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-[11px] font-bold text-rose-300 cursor-pointer"
                  title={
                    isUz
                      ? 'Ro‘yxatdagi barcha jadvallarni birdaniga o‘chirish'
                      : 'Удалить все таблицы сразу'
                  }
                >
                  <Trash2 className="w-3 h-3" />
                  <span>
                    {isUz
                      ? `Barchasini o‘chirish (${filteredSpreadsheets.length})`
                      : `Удалить все (${filteredSpreadsheets.length})`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadDriveSpreadsheets(searchQuery)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                title={isUz ? 'Yangilash' : 'Обновить'}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${sheetsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadDriveSpreadsheets(searchQuery);
            }}
            className="flex gap-1.5"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isUz ? 'Jadval qidirish...' : 'Поиск таблицы...'}
                className="w-full bg-slate-950 border border-white/15 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
            >
              {isUz ? 'Topish' : 'Найти'}
            </button>
          </form>

          {/* Filter & Bulk Select Toolbar */}
          {spreadsheets.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDriveFilter('all')}
                  className={`px-2 py-1 rounded-lg font-bold cursor-pointer ${
                    driveFilter === 'all'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-slate-950 text-slate-400 border border-white/10 hover:text-slate-200'
                  }`}
                >
                  {isUz ? `Barchasi (${spreadsheets.length})` : `Все (${spreadsheets.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => setDriveFilter('created')}
                  className={`px-2 py-1 rounded-lg font-bold cursor-pointer ${
                    driveFilter === 'created'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'bg-slate-950 text-slate-400 border border-white/10 hover:text-slate-200'
                  }`}
                >
                  {isUz ? `Yaratilganlar (${createdCountInDrive})` : `Созданные (${createdCountInDrive})`}
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {filteredSpreadsheets.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleSelectAllVisible}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-950 border border-white/10 text-slate-300 hover:text-white cursor-pointer"
                  >
                    {filteredSpreadsheets.every((s) => selectedSheetIds.has(s.id)) ? (
                      <CheckSquare className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Square className="w-3 h-3 text-slate-500" />
                    )}
                    <span>{isUz ? 'Tanlash' : 'Выбрать'}</span>
                  </button>
                )}

                {selectedSheetIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const chosen = spreadsheets.filter((s) => selectedSheetIds.has(s.id));
                      handleRequestBulkDeleteSheets(
                        chosen,
                        isUz ? 'Tanlangan fayllar' : 'Выбранные таблицы'
                      );
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{selectedSheetIds.size}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="space-y-1.5 max-h-[440px] overflow-y-auto pr-1">
            {sheetsLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin text-emerald-400" />
                <span>{isUz ? 'Jadvallar yuklanmoqda...' : 'Загрузка таблиц...'}</span>
              </div>
            ) : filteredSpreadsheets.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400 space-y-2">
                <p>
                  {driveFilter === 'created'
                    ? isUz
                      ? 'ERP orqali yaratilgan faol jadval topilmadi.'
                      : 'Таблицы, созданные через ERP, не найдены.'
                    : isUz
                      ? 'Google Drive da jadval topilmadi. Yuqoridan shablon yarating yoki havolani joylang.'
                      : 'Таблицы в Google Drive не найдены. Создайте шаблон или вставьте ссылку выше.'}
                </p>
              </div>
            ) : (
              filteredSpreadsheets.map((sp) => {
                const active = selectedMeta?.spreadsheetId === sp.id;
                const isChecked = selectedSheetIds.has(sp.id);
                const isErpCreated = createdSheetIdSet.has(sp.id);
                return (
                  <div
                    key={sp.id}
                    className={`flex items-start gap-2 p-2.5 rounded-xl border transition-all ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-100'
                        : 'bg-slate-950/65 border-white/10 text-slate-200 hover:bg-slate-800/80'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelectSpreadsheet(sp.id);
                      }}
                      className="mt-0.5 text-slate-400 hover:text-white cursor-pointer shrink-0"
                      aria-label={sp.name}
                    >
                      {isChecked ? (
                        <CheckSquare className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void openSpreadsheetById(sp.id)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold truncate">{sp.name}</span>
                        {isErpCreated && (
                          <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[9px] font-black shrink-0">
                            ERP
                          </span>
                        )}
                      </div>
                      {sp.modifiedTime && (
                        <div className="text-[10px] font-mono text-slate-400 mt-1">
                          {new Date(sp.modifiedTime).toLocaleString()}
                        </div>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRequestDeleteSingleSheet(sp);
                      }}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer shrink-0"
                      title={isUz ? 'O‘chirish' : 'Удалить'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Selected Sheet Tab, Column Mapping, Live Preview & ERP Import */}
        <div className="lg:col-span-8 bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md space-y-4">
          {!selectedMeta ? (
            <div className="py-20 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
                <Table2 className="w-6 h-6 text-emerald-300" />
              </div>
              <h4 className="text-sm font-black text-white">
                {isUz
                  ? 'Chapdan Google Sheet jadvalini tanlang yoki yangisini yarating'
                  : 'Выберите таблицу Google Sheets слева или создайте новую'}
              </h4>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {isUz
                  ? 'Shablon yaratganingizdan so‘ng, ma’lumotlarni Google Sheets da to‘ldiring (hatto XS–3XL o‘lcham ustunlari bilan ham) va "Qayta yuklash → ERP ga tortib olish" tugmasini bosing.'
                  : 'После создания шаблона введите заказы в Google Sheets (поддерживаются также колонки размеров XS–3XL), обновите данные и нажмите «Импортировать в ERP».'}
              </p>
            </div>
          ) : (
            <>
              {/* Selected Spreadsheet Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-black text-white truncate">
                      {selectedMeta.properties.title}
                    </h4>
                    <a
                      href={
                        selectedMeta.spreadsheetUrl ||
                        getGoogleSheetWebUrl(selectedMeta.spreadsheetId)
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:text-emerald-200 underline shrink-0"
                    >
                      <span>{isUz ? 'Google Sheets da ochish' : 'Открыть в Sheets'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {isUz ? 'Jami varaqlar:' : 'Листов:'} {selectedMeta.sheets.length} •{' '}
                    {isUz ? 'Qatorlar:' : 'Строк:'} {rawValues.length}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Dynamic Sheet Tab Selector (never hardcodes Sheet1) */}
                  <select
                    value={selectedTabTitle}
                    onChange={(e) => {
                      const nextTab = e.target.value;
                      setSelectedTabTitle(nextTab);
                      if (selectedMeta.properties.title !== 'Published CSV Sheet') {
                        saveLinkedSheetSource({
                          sourceType: 'sheet',
                          spreadsheetId: selectedMeta.spreadsheetId,
                          spreadsheetTitle: selectedMeta.properties.title,
                          sheetTitle: nextTab,
                        });
                        void loadSheetValuesForTab(selectedMeta.spreadsheetId, nextTab);
                      }
                    }}
                    className="bg-slate-950 border border-white/15 rounded-xl px-3 py-1.5 text-xs font-bold text-white focus:outline-none focus:border-emerald-400"
                  >
                    {selectedMeta.sheets.map((st) => (
                      <option key={st.properties.sheetId} value={st.properties.title}>
                        {st.properties.title}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      if (isCsvSourceUrl(selectedMeta.spreadsheetId)) {
                        void openSpreadsheetById(selectedMeta.spreadsheetId);
                      } else {
                        void loadSheetValuesForTab(selectedMeta.spreadsheetId, selectedTabTitle);
                      }
                    }}
                    disabled={valuesLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${valuesLoading ? 'animate-spin' : ''}`} />
                    <span>{isUz ? 'Sheet dan yangilash' : 'Обновить из Sheet'}</span>
                  </button>

                  {selectedMeta.sheets.length > 1 &&
                    selectedMeta.properties.title !== 'Published CSV Sheet' && (
                      <button
                        type="button"
                        onClick={handleRequestPullAllStageTabs}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600/85 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>
                          {isUz ? 'Barcha bosqichlarni yuklash' : 'Импорт всех этапов'}
                        </span>
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={handleRequestExportToSelectedSheet}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600/80 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <ArrowUpFromLine className="w-3.5 h-3.5" />
                    <span>
                      {isUz ? 'ERP dan Sheet ga yozish' : 'Выгрузить ERP в Sheet'}
                    </span>
                  </button>
                </div>
              </div>

              {valuesLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <RefreshCw className="w-4 h-4 animate-spin text-emerald-400" />
                  <span>{isUz ? 'Jadval kataklari o‘qilmoqda...' : 'Чтение ячеек таблицы...'}</span>
                </div>
              ) : rawValues.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  {isUz
                    ? 'Tanlangan varaq bo‘sh. Avval Google Sheets ga ma’lumot kiriting yoki "ERP dan Sheet ga yozish" tugmasini bosing.'
                    : 'Выбранный лист пуст. Введите данные в Google Sheets или выгрузите текущие заказы из ERP.'}
                </div>
              ) : (
                <>
                  {/* Stage Target Selector */}
                  <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-black uppercase tracking-wider text-cyan-300">
                        {isUz
                          ? 'Import / Eksport bosqichini tanlang:'
                          : 'Выберите этап производства для импорта / выгрузки:'}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {isUz
                          ? 'Faqat tanlangan bosqich va uning o‘lchamlari yangilanadi (boshqa bosqichlar saqlanadi)'
                          : 'Обновляется только выбранный этап и его размеры (остальные этапы сохраняются)'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ERP_STAGE_DEFINITIONS.map((stDef) => {
                        const isStageActive = activeStage === stDef.key;
                        return (
                          <button
                            key={stDef.key}
                            type="button"
                            onClick={() => {
                              setActiveStage(stDef.key);
                              setManualMappingOverrides({});
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                              isStageActive
                                ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200 shadow-sm'
                                : 'bg-slate-900 border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/20'
                            }`}
                          >
                            {isUz ? stDef.labelUz : stDef.labelRu}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Header Row Selector & Column Mapping */}
                  <div className="bg-slate-950/70 border border-white/10 rounded-xl p-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-black uppercase tracking-wider text-slate-300">
                          {isUz ? 'Ustunlar mosligi' : 'Сопоставление колонок'}
                        </span>
                        {headerAnalysis.sizeColumns.length > 0 && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-200 border border-amber-500/30">
                            {isUz ? 'O‘lchamlar aniqlandi:' : 'Размеры:'}{' '}
                            {headerAnalysis.sizeColumns.map((s) => s.sizeLabel).join(', ')}
                          </span>
                        )}
                      </div>

                      <label className="flex items-center gap-2 text-[11px] text-slate-300">
                        <span>{isUz ? 'Sarlavha qatori:' : 'Строка заголовков:'}</span>
                        <select
                          value={headerAnalysis.headerRowIndex}
                          onChange={(e) => {
                            setHeaderRowIndex(Number(e.target.value));
                            setManualMappingOverrides({});
                          }}
                          className="bg-slate-900 border border-white/15 rounded-lg px-2 py-1 text-xs font-mono text-white"
                        >
                          {rawValues.slice(0, 10).map((_, idx) => (
                            <option key={idx} value={idx}>
                              #{idx + 1}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                      {MAPPING_FIELD_ORDER.map((fieldKey) => {
                        const meta = ERP_FIELD_LABELS[fieldKey];
                        const mappedIdx = effectiveMapping[fieldKey];
                        return (
                          <div key={fieldKey} className="space-y-1">
                            <label className="block text-[10px] font-bold text-slate-400 truncate">
                              {isUz ? meta.uz : meta.ru}
                              {meta.required && <span className="text-rose-400"> *</span>}
                            </label>
                            <select
                              value={mappedIdx !== undefined ? String(mappedIdx) : ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setManualMappingOverrides((prev) => ({
                                  ...prev,
                                  [fieldKey]: val === '' ? -1 : Number(val),
                                }));
                              }}
                              className={`w-full bg-slate-900 border rounded-lg px-2 py-1 text-[11px] text-white focus:outline-none ${
                                mappedIdx !== undefined && mappedIdx >= 0
                                  ? 'border-emerald-500/40'
                                  : meta.required
                                    ? 'border-rose-500/50'
                                    : 'border-white/10 text-slate-400'
                              }`}
                            >
                              <option value="">{isUz ? '— Tanlanmagan —' : '— Не выбрано —'}</option>
                              {headerAnalysis.headers.map((h, idx) => (
                                <option key={idx} value={String(idx)}>
                                  Col {idx + 1}: {h || '(empty)'}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Preview Table */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold">
                          {isUz ? 'Yangi:' : 'Новых:'} {stats.createCount}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-bold">
                          {isUz ? 'Yangilanadi:' : 'Обновится:'} {stats.updateCount}
                        </span>
                        {stats.invalidCount > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-300 border border-rose-500/30 font-bold">
                            {isUz ? 'Xato (o‘tkaziladi):' : 'Ошибок:'} {stats.invalidCount}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={importMode}
                          onChange={(e) => setImportMode(e.target.value as SheetImportMode)}
                          className="bg-slate-950 border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                        >
                          <option value="upsert">
                            {isUz
                              ? 'Birlashtirish (yangilash + qo‘shish)'
                              : 'Объединить (обновить + добавить)'}
                          </option>
                          <option value="append_new">
                            {isUz ? 'Faqat yangilarini qo‘shish' : 'Добавить только новые'}
                          </option>
                          <option value="replace_all">
                            {isUz
                              ? 'Barcha zakazlarni almashtirish'
                              : 'Заменить все заказы ERP'}
                          </option>
                        </select>

                        <button
                          type="button"
                          disabled={stats.validCount === 0}
                          onClick={handleRequestPullIntoErp}
                          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black cursor-pointer shadow-lg shadow-emerald-900/30"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5" />
                          <span>
                            {isUz
                              ? `ERP ga tortib olish (${stats.validCount})`
                              : `Импортировать в ERP (${stats.validCount})`}
                          </span>
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-[340px] border border-white/10 rounded-xl bg-slate-950/70">
                      <table className="w-full text-[11px] border-collapse">
                        <thead className="sticky top-0 bg-slate-900 text-slate-300 border-b border-white/10 z-10">
                          <tr>
                            <th className="text-left px-2.5 py-2">#</th>
                            <th className="text-left px-2.5 py-2">{isUz ? 'Holat' : 'Статус'}</th>
                            <th className="text-left px-2.5 py-2">{isUz ? 'Oy' : 'Месяц'}</th>
                            <th className="text-left px-2.5 py-2">{isUz ? 'Brend' : 'Бренд'}</th>
                            <th className="text-left px-2.5 py-2">{isUz ? 'Zakaz№' : 'Заказ№'}</th>
                            <th className="text-left px-2.5 py-2">{isUz ? 'Model' : 'Модель'}</th>
                            <th className="text-left px-2.5 py-2">{isUz ? 'Rang' : 'Цвет'}</th>
                            <th className={`text-right px-2 py-2 ${activeStage === 'order' ? 'text-cyan-300 bg-cyan-500/10' : ''}`}>
                              {isUz ? 'Zakaz' : 'Заказ'}
                            </th>
                            <th className={`text-right px-2 py-2 ${activeStage === 'cutting' ? 'text-cyan-300 bg-cyan-500/10' : ''}`}>
                              {isUz ? 'Kroy' : 'Крой'}
                            </th>
                            <th className={`text-right px-2 py-2 ${activeStage === 'distribution' ? 'text-cyan-300 bg-cyan-500/10' : ''}`}>
                              {isUz ? 'Taqsim' : 'Раздача'}
                            </th>
                            <th className={`text-right px-2 py-2 ${activeStage === 'sewing' ? 'text-cyan-300 bg-cyan-500/10' : ''}`}>
                              {isUz ? 'Tikuv' : 'Пошив'}
                            </th>
                            <th className={`text-right px-2 py-2 ${activeStage === 'packaging' ? 'text-cyan-300 bg-cyan-500/10' : ''}`}>
                              {isUz ? 'Qadoq' : 'Упак.'}
                            </th>
                            <th className={`text-right px-2 py-2 ${activeStage === 'defect' ? 'text-rose-300 bg-rose-500/10' : ''}`}>
                              {isUz ? 'Brak' : 'Брак'}
                            </th>
                            <th className={`text-right px-2 py-2 ${activeStage === 'shipped' ? 'text-indigo-300 bg-indigo-500/10' : ''}`}>
                              {isUz ? 'Otgruz' : 'Отгр.'}
                            </th>
                            <th className="text-left px-2.5 py-2">{isUz ? 'O‘lchamlar' : 'Размеры'}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {parsedRows.slice(0, 120).map((item) => {
                            const sizeKeys = Object.keys(item.sizeValues);
                            return (
                              <tr
                                key={`${item.sheetRowNumber}-${item.row.orderNo}`}
                                className="border-b border-white/5 text-slate-200 hover:bg-white/5"
                              >
                                <td className="px-2.5 py-1.5 font-mono text-slate-500">
                                  {item.sheetRowNumber}
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  {item.action === 'create' ? (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[10px]">
                                      {isUz ? 'Yangi' : 'Новый'}
                                    </span>
                                  ) : item.action === 'update' ? (
                                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-bold text-[10px]">
                                      {isUz ? 'Yangilash' : 'Обновить'}
                                    </span>
                                  ) : (
                                    <span
                                      title={item.validationError}
                                      className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold text-[10px]"
                                    >
                                      {item.validationError || (isUz ? 'Xato' : 'Ошибка')}
                                    </span>
                                  )}
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">{item.row.month}</td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">{item.row.brand || '—'}</td>
                                <td className="px-2.5 py-1.5 font-bold text-white whitespace-nowrap">
                                  {item.row.orderNo || '—'}
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">{item.row.model || '—'}</td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  {item.row.color}
                                  {item.row.rost ? ` (${item.row.rost})` : ''}
                                </td>
                                <td className="px-2 py-1.5 text-right font-mono tabular-nums font-bold text-blue-300">
                                  {item.row.qtyOrder}
                                </td>
                                <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                                  {item.row.qtyCut}
                                </td>
                                <td className="px-2 py-1.5 text-right font-mono tabular-nums text-sky-300">
                                  {item.row.qtyDistribution}
                                </td>
                                <td className="px-2 py-1.5 text-right font-mono tabular-nums text-emerald-300">
                                  {item.row.qtySewing}
                                </td>
                                <td className="px-2 py-1.5 text-right font-mono tabular-nums text-amber-300">
                                  {item.row.qtyPackaging}
                                </td>
                                <td className="px-2 py-1.5 text-right font-mono tabular-nums text-rose-300">
                                  {item.row.qtyDefect}
                                </td>
                                <td className="px-2 py-1.5 text-right font-mono tabular-nums text-indigo-300">
                                  {item.row.qtyShipped}
                                </td>
                                <td className="px-2.5 py-1.5 text-[10px] font-mono text-slate-400 whitespace-nowrap">
                                  {sizeKeys.length > 0
                                    ? sizeKeys.map((k) => `${k}:${item.sizeValues[k]}`).join(' ')
                                    : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
      )}

      {/* Create Template Spreadsheet Modal */}
      {showNewSheetModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateTemplateSubmit}
            className="bg-slate-900 border border-white/15 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-sm font-black text-white">
              {isUz
                ? 'Yangi ERP Google Sheet shablonini yaratish'
                : 'Создать шаблон Google Sheet для Tex ERP'}
            </h3>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  {isUz ? 'Jadval nomi' : 'Название таблицы'}
                </label>
                <input
                  type="text"
                  required
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  {isUz ? 'Jadval turi (Bosqichlar bo‘yicha)' : 'Формат шаблона (по этапам)'}
                </label>
                <select
                  value={templateMode}
                  onChange={(e) =>
                    setTemplateMode(e.target.value as 'multi_stage' | ErpStageKey)
                  }
                  className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
                >
                  <option value="multi_stage">
                    {isUz
                      ? 'Barcha 7 bosqich alohida varaqda (Buyurtma → Otgruzka + Umumiy)'
                      : 'Все 7 этапов отдельными листами (Заказ → Отгрузка + Общий)'}
                  </option>
                  {ERP_STAGE_DEFINITIONS.map((st) => (
                    <option key={st.key} value={st.key}>
                      {isUz ? `Faqat: ${st.labelUz}` : `Только: ${st.labelRu}`}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-start gap-2.5 bg-slate-950/70 border border-white/10 rounded-xl p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newSheetIncludeExisting}
                  onChange={(e) => setNewSheetIncludeExisting(e.target.checked)}
                  disabled={ledgerRows.length === 0}
                  className="mt-0.5 accent-emerald-500"
                />
                <span className="text-xs text-slate-300 leading-relaxed">
                  {isUz
                    ? `Joriy ${ledgerRows.length} ta ERP buyurtma qatorini ham shablonga yuklash`
                    : `Загрузить текущие заказы ERP (${ledgerRows.length} строк) в созданный шаблон`}
                </span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowNewSheetModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                {isUz ? 'Bekor qilish' : 'Отмена'}
              </button>
              <button
                type="submit"
                disabled={!newSheetTitle.trim()}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {isUz ? 'Davom etish' : 'Продолжить'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
