import React, { useMemo, useState, useEffect } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  Folder,
  FolderOpen,
  ArrowLeft,
  Search,
  FileText,
  FileSpreadsheet,
  Save,
  Plus,
  Filter,
  Ruler,
  MessageSquare,
  CheckCircle2,
  Trash2,
  Table as TableIcon,
  LayoutGrid,
  Check,
  Sparkles
} from 'lucide-react';
import {
  FactoryLedgerRow,
  OrderSizeMatrix,
  SizeCellValues,
  SizePresetId,
  SIZE_PRESETS,
  COMMON_COLORS,
  ROST_OPTIONS,
  getEffectiveDisplaySizes,
  getPopulatedSizes
} from '../lib/ordersSizeStore';
import { registerCyrillicFonts } from '../lib/pdfCyrillicFonts';
import { getBoldPdfTableStyles } from '../lib/pdfTableTheme';
import { formatMonthLabel } from '../lib/monthFormatter';
import { buildFiveStageExcelExportMatrix } from '../services/googleSheetsService';
import OrdersExcelGrid, { ExcelColumnDef } from './OrdersExcelGrid';
import { Language } from '../locales';

interface OrdersFoldersViewProps {
  allRows: FactoryLedgerRow[];
  sizeMatrices: Record<string, OrderSizeMatrix>;
  monthsList: string[];
  brandsList: string[];
  hasUnsavedChanges: boolean;
  onUpdateRowField: (
    rowId: string,
    field: 'brand' | 'orderNo' | 'model' | 'color' | 'colorCode' | 'rost' | 'month' | 'notes' | 'qtyShipped',
    val: string
  ) => void;
  onUpdateSizeCell: (rowId: string, sizeName: string, stage: keyof SizeCellValues, val: string) => void;
  onUpdateDefect: (rowId: string, val: string) => void;
  onChangeSizePreset: (rowId: string, presetId: Exclude<SizePresetId, 'custom'>) => void;
  onAddSizeColumn: (rowId: string, newSize: string) => void;
  onAddColorToFolder: (orderNo: string, templateRow?: FactoryLedgerRow) => void;
  onAddBlankExcelRow?: (sizes: string[], cloneFromRow?: FactoryLedgerRow) => string;
  onBulkPasteCells?: (
    startRowIdx: number,
    startColIdx: number,
    visibleRows: FactoryLedgerRow[],
    colKeys: ExcelColumnDef[],
    stage: keyof SizeCellValues,
    pastedGrid: string[][],
    defaultSizes: string[],
    subRowTargets?: Array<{ row: FactoryLedgerRow; stage: keyof SizeCellValues }>
  ) => void;
  onStructuredExcelPaste?: (parsedGrid: string[][]) => void;
  onOpenPhotoForRow?: (rowId: string) => void;
  onExportSelectedToGoogleSheets?: (
    selectedRows: FactoryLedgerRow[],
    titleSuffix?: string,
    stages?: Array<keyof SizeCellValues>,
    sizes?: string[]
  ) => void;
  isExportingToSheets?: boolean;
  modelImages?: Record<string, string>;
  onRequestDeleteFolder: (orderNo: string) => void;
  onRequestDeleteRow: (row: FactoryLedgerRow) => void;
  onSaveAll: () => void;
  onNotice: (msg: string) => void;
  onGenerateGoogleDocReport?: (orderNo: string) => void;
  lang: Language;
}

const STAGES: Array<{ key: keyof SizeCellValues; uz: string; ru: string; tone: string }> = [
  { key: 'order', uz: 'Buyurtma', ru: 'Заказ', tone: 'text-blue-300' },
  { key: 'cut', uz: 'Kroy', ru: 'Крой', tone: 'text-sky-300' },
  { key: 'dist', uz: 'Taqsimot', ru: 'Раздача', tone: 'text-teal-300' },
  { key: 'sew', uz: 'Tikuv', ru: 'Пошив', tone: 'text-emerald-300' },
  { key: 'pack', uz: 'Qadoq (1-sort)', ru: 'Упак. (1-сорт)', tone: 'text-amber-300 font-bold' }
];

const ALL_FIVE_STAGES: Array<keyof SizeCellValues> = ['order', 'cut', 'dist', 'sew', 'pack'];

function fmtInt(val: number): string {
  return Math.round(val || 0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export default function OrdersFoldersView({
  allRows,
  sizeMatrices,
  monthsList,
  brandsList,
  hasUnsavedChanges,
  onUpdateRowField,
  onUpdateSizeCell,
  onUpdateDefect,
  onChangeSizePreset,
  onAddSizeColumn,
  onAddColorToFolder,
  onAddBlankExcelRow,
  onBulkPasteCells,
  onStructuredExcelPaste,
  onOpenPhotoForRow,
  onExportSelectedToGoogleSheets,
  isExportingToSheets = false,
  modelImages = {},
  onRequestDeleteFolder,
  onRequestDeleteRow,
  onSaveAll,
  onNotice,
  onGenerateGoogleDocReport,
  lang
}: OrdersFoldersViewProps) {
  const isUz = lang === 'uz';

  // Filters for Folder List & Report Export
  const [filterMonth, setFilterMonth] = useState<string>('all');
  const [filterBrand, setFilterBrand] = useState<string>('all');
  const [searchOrder, setSearchOrder] = useState<string>('');
  const [selectedFolderOrderNos, setSelectedFolderOrderNos] = useState<string[]>([]);

  // Currently opened folder (null = folder list view)
  const [openedOrderNo, setOpenedOrderNo] = useState<string | null>(null);
  const [folderViewMode, setFolderViewMode] = useState<'excel5' | 'cards'>('excel5');
  const [selectedExcelRowId, setSelectedExcelRowId] = useState<string>('');

  // Filters inside an opened folder
  const [insideColorFilter, setInsideColorFilter] = useState<string>('all');
  const [insideStageFilter, setInsideStageFilter] = useState<'all' | keyof SizeCellValues>('all');
  const [customSizeInputs, setCustomSizeInputs] = useState<Record<string, string>>({});
  const [cardManualSizes, setCardManualSizes] = useState<Record<string, string[]>>({});

  const availableMonths = useMemo(() => {
    const s = new Set<string>(monthsList);
    allRows.forEach(r => {
      if (r.month?.trim()) s.add(r.month.trim());
    });
    return Array.from(s);
  }, [allRows, monthsList]);

  const availableBrands = useMemo(() => {
    const s = new Set<string>(brandsList);
    allRows.forEach(r => {
      if (r.brand?.trim()) s.add(r.brand.trim());
    });
    return Array.from(s);
  }, [allRows, brandsList]);

  // Filtered rows across folder list filters
  const filteredCommittedRows = useMemo(() => {
    const q = searchOrder.trim().toLowerCase();
    return allRows.filter(r => {
      if (filterMonth !== 'all' && (r.month || '') !== filterMonth) return false;
      if (filterBrand !== 'all' && (r.brand || '') !== filterBrand) return false;
      if (q && !(r.orderNo || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allRows, filterMonth, filterBrand, searchOrder]);

  // Distinct folder names (ONLY orderNo)
  const folderOrderNos = useMemo(() => {
    const set = new Set<string>();
    filteredCommittedRows.forEach(r => {
      const ord = (r.orderNo || '').trim();
      if (ord) set.add(ord);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [filteredCommittedRows]);

  const targetFolderExportRows = useMemo(() => {
    if (selectedFolderOrderNos.length === 0) return filteredCommittedRows;
    const selectedSet = new Set(selectedFolderOrderNos);
    return filteredCommittedRows.filter(r => selectedSet.has((r.orderNo || '').trim()));
  }, [filteredCommittedRows, selectedFolderOrderNos]);

  // Rows belonging to currently opened order folder
  const folderRowsAll = useMemo(() => {
    if (!openedOrderNo) return [];
    return allRows.filter(r => (r.orderNo || '').trim() === openedOrderNo);
  }, [allRows, openedOrderNo]);

  // Close folder automatically if all its rows were deleted
  useEffect(() => {
    if (openedOrderNo && !allRows.some(r => (r.orderNo || '').trim() === openedOrderNo)) {
      setOpenedOrderNo(null);
    }
  }, [openedOrderNo, allRows]);

  useEffect(() => {
    if (folderRowsAll.length > 0 && !folderRowsAll.some(r => r.id === selectedExcelRowId)) {
      setSelectedExcelRowId(folderRowsAll[0].id);
    }
  }, [folderRowsAll, selectedExcelRowId]);

  const folderColorsList = useMemo(() => {
    const set = new Set<string>();
    folderRowsAll.forEach(r => {
      const lbl = (r.color || '').trim() || (isUz ? 'Rangsiz' : 'Без цвета');
      set.add(lbl);
    });
    return Array.from(set);
  }, [folderRowsAll, isUz]);

  const visibleFolderRows = useMemo(() => {
    return folderRowsAll.filter(r => {
      if (insideColorFilter === 'all') return true;
      const lbl = (r.color || '').trim() || (isUz ? 'Rangsiz' : 'Без цвета');
      return lbl === insideColorFilter;
    });
  }, [folderRowsAll, insideColorFilter, isUz]);

  const handleToggleFolderSelect = (orderNo: string) => {
    setSelectedFolderOrderNos(prev =>
      prev.includes(orderNo) ? prev.filter(o => o !== orderNo) : [...prev, orderNo]
    );
  };

  const handleToggleAllFoldersSelection = () => {
    if (folderOrderNos.length === 0) return;
    if (selectedFolderOrderNos.length === folderOrderNos.length) {
      setSelectedFolderOrderNos([]);
    } else {
      setSelectedFolderOrderNos([...folderOrderNos]);
    }
  };

  const handleExportFiveStageXlsx = (rowsToExport: FactoryLedgerRow[], filePrefix: string) => {
    if (rowsToExport.length === 0) {
      onNotice(isUz ? "Excel eksporti uchun ma'lumot yo'q" : 'Нет данных для экспорта в Excel');
      return;
    }
    const { aoa } = buildFiveStageExcelExportMatrix(rowsToExport, sizeMatrices, lang, ALL_FIVE_STAGES);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
      { wch: 5 },
      { wch: 15 },
      { wch: 14 },
      { wch: 15 },
      { wch: 20 },
      { wch: 14 },
      { wch: 12 },
      { wch: 10 },
      { wch: 12 },
      ...Array.from({ length: Math.max(1, (aoa[0]?.length || 16) - 15) }, () => ({ wch: 8 })),
      { wch: 11 },
      { wch: 9 },
      { wch: 10 },
      { wch: 11 },
      { wch: 9 },
      { wch: 22 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, isUz ? '5_Bosqich' : '5_Этапов');
    XLSX.writeFile(wb, `${filePrefix}_${new Date().toISOString().split('T')[0]}.xlsx`);
    onNotice(
      isUz
        ? `5-bosqichli Excel (.xlsx) yuklab olindi (${rowsToExport.length} qator)`
        : `5-этапный Excel (.xlsx) скачан (${rowsToExport.length} строк)`
    );
  };

  // Export PDF for filtered list OR opened folder OR single color row (crisp dark bold styling)
  const handleExportFolderReportPdf = async (
    rowsToPrint: FactoryLedgerRow[],
    reportTitle: string,
    fileName: string
  ) => {
    if (rowsToPrint.length === 0) {
      onNotice(isUz ? "PDF uchun ma'lumot topilmadi." : 'Нет данных для формирования PDF.');
      return;
    }
    try {
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const fontName = await registerCyrillicFonts(doc);
      const compactTheme = getBoldPdfTableStyles(fontName, { compact: true, bodyFontSize: 8.2, headFontSize: 8.5, cellPadding: 1.5 });
      const detailTheme = getBoldPdfTableStyles(fontName, { halign: 'center', bodyFontSize: 9.5, headFontSize: 9.8, cellPadding: 2.2 });

      doc.setFont(fontName, 'bold');
      doc.setFontSize(14);
      doc.setTextColor(15, 23, 42);
      doc.text(reportTitle, 10, 14);

      doc.setFont(fontName, 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(30, 41, 59);
      doc.text(
        `${isUz ? 'Sana' : 'Дата'}: ${new Date().toLocaleDateString('ru-RU')}   |   ${
          isUz ? 'Qatorlar' : 'Строк'
        }: ${rowsToPrint.length}`,
        10,
        20.5
      );

      // Summary table of rows + differences + notes
      autoTable(doc, {
        startY: 24,
        head: [
          [
            '№',
            isUz ? 'Zakaz' : 'Заказ',
            isUz ? 'Model' : 'Модель',
            isUz ? 'Rang / Rost' : 'Цвет / Рост',
            isUz ? 'Buyurtma' : 'Заказ',
            isUz ? 'Kroy' : 'Крой',
            isUz ? 'Taqsimot' : 'Раздача',
            isUz ? 'Kroy−Taqs' : 'Крой−Разд',
            isUz ? 'Tikuv' : 'Пошив',
            isUz ? 'Taqs−Tik' : 'Разд−Пош',
            isUz ? 'Qadoq (1-s)' : 'Уп (1-с)',
            isUz ? 'Tik−Qad(1s)' : 'Пош−Уп(1с)',
            isUz ? 'Brak' : 'Брак',
            isUz ? 'Tik−(1s+Brak)' : 'Пош−(1с+Бр)',
            isUz ? 'Izoh' : 'Примечание'
          ]
        ],
        body: rowsToPrint.map((r, i) => {
          const totalPack = (r.qtyPackaging || 0) + (r.qtyDefect || 0);
          return [
            String(i + 1),
            r.orderNo || '—',
            r.model || '—',
            [r.color || (isUz ? 'Rangsiz' : 'Без цвета'), r.rost].filter(Boolean).join(' • '),
            fmtInt(r.qtyOrder),
            fmtInt(r.qtyCut),
            fmtInt(r.qtyDistribution),
            fmtInt((r.qtyCut || 0) - (r.qtyDistribution || 0)),
            fmtInt(r.qtySewing),
            fmtInt((r.qtyDistribution || 0) - (r.qtySewing || 0)),
            fmtInt(r.qtyPackaging),
            fmtInt((r.qtySewing || 0) - (r.qtyPackaging || 0)),
            fmtInt(r.qtyDefect),
            fmtInt((r.qtySewing || 0) - totalPack),
            r.notes || ''
          ];
        }),
        theme: 'grid',
        styles: compactTheme.styles,
        headStyles: compactTheme.headStyles,
        alternateRowStyles: compactTheme.alternateRowStyles,
        margin: { left: 6, right: 6 }
      });

      // Add per-color size breakdown pages for detailed view
      rowsToPrint.forEach(r => {
        const mat = sizeMatrices[r.id];
        if (!mat) return;
        const sizes = getEffectiveDisplaySizes(mat);
        if (sizes.length === 0) return;

        doc.addPage('a4', 'landscape');
        doc.setFont(fontName, 'bold');
        doc.setFontSize(13.5);
        doc.setTextColor(15, 23, 42);
        doc.text(
          `${r.orderNo} — ${r.model} — ${r.color || (isUz ? 'Rangsiz' : 'Без цвета')}${r.rost ? ` (${r.rost})` : ''}`,
          10,
          14
        );
        doc.setFont(fontName, 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(30, 41, 59);
        doc.text(
          `${r.brand ? `${r.brand} | ` : ''}${r.month || '—'} | ${isUz ? 'Izoh' : 'Примечание'}: ${r.notes || '—'}`,
          10,
          20.5
        );

        const stagesRows = STAGES.map(st => {
          let sum = 0;
          const cells = sizes.map(sz => {
            const v = Number(mat.values?.[sz]?.[st.key]) || 0;
            sum += v;
            return v > 0 ? String(v) : '-';
          });
          return [isUz ? st.uz : st.ru, ...cells, fmtInt(sum)];
        });

        autoTable(doc, {
          startY: 25,
          head: [[isUz ? 'Bosqich' : 'Этап', ...sizes, isUz ? 'JAMI' : 'ВСЕГО']],
          body: stagesRows,
          theme: 'grid',
          styles: detailTheme.styles,
          headStyles: detailTheme.headStyles,
          alternateRowStyles: detailTheme.alternateRowStyles,
          margin: { left: 8, right: 8 }
        });
      });

      doc.save(fileName);
      onNotice(isUz ? 'PDF hisobot muvaffaqiyatli yuklab olindi!' : 'PDF-отчёт успешно скачан!');
    } catch (err) {
      console.error('Folder PDF export error:', err);
      onNotice(isUz ? 'PDF yaratishda xatolik.' : 'Ошибка при создании PDF.');
    }
  };

  // =========================================================================
  // VIEW 1: CLEAN FOLDER LIST + MULTI-SELECT EXCEL / GOOGLE SHEETS / PDF EXPORT
  // =========================================================================
  if (!openedOrderNo) {
    const selectedLabel =
      selectedFolderOrderNos.length > 0
        ? `(${selectedFolderOrderNos.length})`
        : folderOrderNos.length > 0
        ? `(${folderOrderNos.length})`
        : '';

    return (
      <div className="space-y-4 text-white animate-fadeIn">
        {/* Top Filters & Excel / Sheets / PDF Bar */}
        <div className="bg-[#060f28]/95 backdrop-blur-md border border-[#1e3a6e] rounded-2xl p-4 shadow-xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                <Folder className="w-5 h-5 text-amber-400" />
                <span>
                  {isUz
                    ? "ZAKAZLARNI YANGILASH (PAPKALAR BO'YICHA)"
                    : 'ОБНОВЛЕНИЕ ЗАКАЗОВ (ПО ПАПКАМ)'}
                </span>
              </h2>
              <p className="text-xs text-cyan-300 mt-0.5">
                {isUz
                  ? "Zakaz papkasini oching — ichida 5-bosqichli Ctrl+V Excel jadvali va rang kartochkalari ochiladi. O'zgarishlar brauzerda avto-saqlanadi, «Saqlash» bosilgach bazaga yoziladi."
                  : 'Откройте папку заказа — внутри открывается 5-этапная Excel-таблица (Ctrl+V) и карточки цветов. Правки автосохраняются в браузере, запись в базу — по кнопке «Сохранить».'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {folderOrderNos.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleAllFoldersSelection}
                  className="px-3 py-2 bg-[#0b1838] hover:bg-[#132554] text-slate-200 font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer border border-[#1e3a6e] whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5 text-cyan-400" />
                  <span>
                    {selectedFolderOrderNos.length === folderOrderNos.length
                      ? isUz
                        ? 'Tanlovni bekor qilish'
                        : 'Снять выделение'
                      : isUz
                      ? 'Barchasini tanlash'
                      : 'Выбрать все'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  handleExportFiveStageXlsx(
                    targetFolderExportRows,
                    selectedFolderOrderNos.length === 1
                      ? `Zakaz_${selectedFolderOrderNos[0]}`
                      : 'Zakazlar_Papkalar_5_Bosqich'
                  )
                }
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow border border-emerald-400/40 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>
                  {isUz ? `Excel (.xlsx) ${selectedLabel}` : `Excel (.xlsx) ${selectedLabel}`}
                </span>
              </button>

              {onExportSelectedToGoogleSheets && (
                <button
                  type="button"
                  disabled={isExportingToSheets}
                  onClick={() =>
                    onExportSelectedToGoogleSheets(
                      targetFolderExportRows,
                      selectedFolderOrderNos.length > 0
                        ? selectedFolderOrderNos.join(', ')
                        : isUz
                        ? 'Papkalar'
                        : 'Папки',
                      ALL_FIVE_STAGES
                    )
                  }
                  className="px-3.5 py-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>
                    {isExportingToSheets
                      ? isUz
                        ? 'Yuklanmoqda...'
                        : 'Экспорт...'
                      : `Google Sheets ${selectedLabel}`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  handleExportFolderReportPdf(
                    targetFolderExportRows,
                    isUz
                      ? 'ZAKAZLAR PAPKALARI HISOBOTI — CHUST TEXTILE'
                      : 'ОТЧЁТ ПО ПАПКАМ ЗАКАЗОВ — CHUST TEXTILE',
                    `Zakazlar_Hisobot_${new Date().toISOString().split('T')[0]}.pdf`
                  )
                }
                className="px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow border border-rose-400/40 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{isUz ? `Alohida Otchet PDF ${selectedLabel}` : `Отдельный отчёт PDF ${selectedLabel}`}</span>
              </button>
            </div>
          </div>

          {hasUnsavedChanges && (
            <div className="bg-amber-500/15 border border-amber-400/40 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
              <div className="flex items-center gap-2 font-bold">
                <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                <span>
                  {isUz
                    ? "Papkadagi o'zgarishlar brauzerda vaqtinchalik saqlandi. Bazaga va Monitoringga yozish uchun «Saqlash» tugmasini bosing."
                    : 'Изменения в папках автосохранены в браузере. Для записи в базу и Мониторинг нажмите «Сохранить».'}
                </span>
              </div>
              <button
                type="button"
                onClick={onSaveAll}
                className="px-3 py-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black rounded-lg text-xs flex items-center gap-1 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isUz ? 'Saqlash' : 'Сохранить'}</span>
              </button>
            </div>
          )}

          {/* Filter Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchOrder}
                onChange={e => setSearchOrder(e.target.value)}
                placeholder={isUz ? 'Zakaz № bo‘yicha qidirish...' : 'Поиск по № заказа...'}
                className="w-full pl-9 pr-3 py-2 bg-[#0b1838] border border-[#1e3a6e] rounded-xl text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
              />
            </div>

            <select
              value={filterMonth}
              onChange={e => setFilterMonth(e.target.value)}
              className="px-3 py-2 bg-[#0b1838] border border-[#1e3a6e] rounded-xl text-xs font-bold text-slate-100 focus:outline-none cursor-pointer"
            >
              <option value="all">{isUz ? 'Barcha oylar' : 'Все месяцы'}</option>
              {availableMonths.map(m => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              value={filterBrand}
              onChange={e => setFilterBrand(e.target.value)}
              className="px-3 py-2 bg-[#0b1838] border border-[#1e3a6e] rounded-xl text-xs font-bold text-slate-100 focus:outline-none cursor-pointer"
            >
              <option value="all">{isUz ? 'Barcha brendlar' : 'Все бренды'}</option>
              {availableBrands.map(b => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Folder Grid */}
        {folderOrderNos.length === 0 ? (
          <div className="bg-[#060f28]/90 border border-[#1e3a6e] rounded-2xl p-12 text-center text-slate-300 text-sm">
            {isUz
              ? "Saqlangan zakazlar topilmadi. Avval «Ma'lumot kiritish (Excel)» bo'limida zakaz qo'shib saqlang."
              : 'Сохранённых заказов не найдено. Сначала добавьте и сохраните заказы в «Ввод данных (Excel-таблица)».'}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {folderOrderNos.map(orderNo => {
              const isChecked = selectedFolderOrderNos.includes(orderNo);
              return (
                <div
                  key={`fld-${orderNo}`}
                  className={`group relative rounded-xl flex items-center shadow-lg transition-all border ${
                    isChecked
                      ? 'bg-[#122a63] border-cyan-400 ring-1 ring-cyan-400/50'
                      : 'bg-[#0b1838]/95 hover:bg-[#122658] border-[#1e3a6e] hover:border-amber-400/70'
                  }`}
                >
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      handleToggleFolderSelect(orderNo);
                    }}
                    className={`ml-2.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                      isChecked
                        ? 'bg-cyan-400 border-cyan-300 text-slate-950'
                        : 'bg-slate-900/90 border-slate-600 text-transparent hover:border-cyan-400'
                    }`}
                    title={isUz ? 'Eksport uchun tanlash' : 'Выбрать для экспорта'}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setOpenedOrderNo(orderNo);
                      setInsideColorFilter('all');
                      setInsideStageFilter('all');
                    }}
                    className="flex-1 min-w-0 px-2.5 py-4 flex items-center gap-2 cursor-pointer text-left"
                  >
                    <Folder className="w-5 h-5 text-amber-400 group-hover:scale-110 transition-transform shrink-0" />
                    <span className="font-black text-sm text-white truncate tracking-wide">{orderNo}</span>
                  </button>

                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      onRequestDeleteFolder(orderNo);
                    }}
                    className="mr-1.5 p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/20 border border-transparent hover:border-rose-500/40 cursor-pointer transition-colors shrink-0"
                    title={isUz ? "Zakaz papkasini o'chirish" : 'Удалить папку заказа'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: INSIDE AN ORDER FOLDER (5-Stage Excel Ctrl+V + Color Cards)
  // =========================================================================
  const firstRow = folderRowsAll[0];

  return (
    <div className="space-y-4 text-white animate-fadeIn">
      {/* Top Folder Header + Mode Toggle + Excel / Sheets / PDF + Save */}
      <div className="bg-[#060f28]/95 backdrop-blur-md border border-[#1e3a6e] rounded-2xl p-4 shadow-2xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => setOpenedOrderNo(null)}
              className="px-3 py-2 bg-[#0b1838] hover:bg-[#132554] border border-[#1e3a6e] rounded-xl text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4 text-cyan-400" />
              <span>{isUz ? 'Papkalar ro‘yxati' : 'Назад к папкам'}</span>
            </button>

            <div className="flex items-center gap-2">
              <FolderOpen className="w-6 h-6 text-amber-400 shrink-0" />
              <div>
                <h2 className="text-base sm:text-lg font-black text-white tracking-wide">
                  {openedOrderNo}
                </h2>
                <div className="text-[11px] text-cyan-300 flex flex-wrap items-center gap-1.5">
                  <span>{firstRow?.brand || '—'}</span>
                  <span>·</span>
                  <span>{firstRow?.model || '—'}</span>
                  <span>·</span>
                  <span>
                    {folderRowsAll.length} {isUz ? 'ta rang/qator' : 'цветов/строк'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-slate-950/90 border border-slate-700 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setFolderViewMode('excel5')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
                  folderViewMode === 'excel5'
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <TableIcon className="w-3.5 h-3.5" />
                <span>{isUz ? '5-bosqich Excel (Ctrl+V)' : 'Excel 5 этапов (Ctrl+V)'}</span>
              </button>
              <button
                type="button"
                onClick={() => setFolderViewMode('cards')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-black flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
                  folderViewMode === 'cards'
                    ? 'bg-amber-400 text-slate-950 shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>{isUz ? 'Rang kartochkalari' : 'Карточки цветов'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => onAddColorToFolder(openedOrderNo, firstRow)}
              className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isUz ? 'Yangi rang qo‘shish' : 'Добавить цвет'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                handleExportFiveStageXlsx(visibleFolderRows, `Zakaz_${openedOrderNo}_5_Bosqich`)
              }
              className="px-3 py-2 bg-teal-600 hover:bg-teal-500 text-white font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow border border-teal-400/40 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel (.xlsx)</span>
            </button>

            {onExportSelectedToGoogleSheets && (
              <button
                type="button"
                disabled={isExportingToSheets}
                onClick={() =>
                  onExportSelectedToGoogleSheets(visibleFolderRows, openedOrderNo, ALL_FIVE_STAGES)
                }
                className="px-3 py-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{isExportingToSheets ? (isUz ? 'Yuklanmoqda...' : 'Экспорт...') : 'Google Sheets'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                handleExportFolderReportPdf(
                  visibleFolderRows,
                  `${isUz ? 'ZAKAZ HISOBOTI' : 'ОТЧЁТ ПО ЗАКАЗУ'}: ${openedOrderNo}`,
                  `Zakaz_${openedOrderNo}_${new Date().toISOString().split('T')[0]}.pdf`
                )
              }
              className="px-3 py-2 bg-rose-600 hover:bg-rose-500 text-white font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow border border-rose-400/40 whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{isUz ? 'Zakaz PDF' : 'PDF заказа'}</span>
            </button>

            {onGenerateGoogleDocReport && (
              <button
                type="button"
                onClick={() => onGenerateGoogleDocReport(openedOrderNo)}
                className="px-3 py-2 bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow border border-cyan-400/40 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Google Doc</span>
              </button>
            )}

            <button
              type="button"
              onClick={onSaveAll}
              className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer shadow whitespace-nowrap shrink-0 border ${
                hasUnsavedChanges
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-300 ring-2 ring-emerald-400/40'
                  : 'bg-emerald-700 hover:bg-emerald-600 text-white border-emerald-500/60'
              }`}
            >
              {hasUnsavedChanges ? <Save className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              <span>
                {hasUnsavedChanges
                  ? isUz
                    ? "O'zgarishlarni saqlash"
                    : 'Сохранить изменения'
                  : isUz
                  ? 'Saqlangan'
                  : 'Сохранено'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onRequestDeleteFolder(openedOrderNo)}
              className="px-3 py-2 bg-rose-950/90 hover:bg-rose-700 text-rose-200 hover:text-white border border-rose-500/40 font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow whitespace-nowrap shrink-0 transition-colors"
              title={isUz ? "Butun zakazni o'chirish" : 'Удалить весь заказ'}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{isUz ? "Zakazni o'chirish" : 'Удалить заказ'}</span>
            </button>
          </div>
        </div>

        {hasUnsavedChanges && (
          <div className="bg-amber-500/15 border border-amber-400/40 rounded-xl px-3.5 py-2 flex items-center gap-2 text-xs text-amber-200 font-bold">
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              {isUz
                ? "O'zgarishlar brauzerda vaqtinchalik saqlandi — bazaga va Monitoringga yozish uchun «O'zgarishlarni saqlash» tugmasini bosing."
                : 'Изменения автосохранены в браузере — для записи в базу и Мониторинг нажмите «Сохранить изменения».'}
            </span>
          </div>
        )}

        {/* Filters Inside Folder */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#1e3a6e]/70 text-xs">
          <div className="flex items-center gap-1.5 text-cyan-300 font-bold">
            <Filter className="w-3.5 h-3.5" />
            <span>{isUz ? 'Filtrlar:' : 'Фильтры:'}</span>
          </div>

          <select
            value={insideColorFilter}
            onChange={e => setInsideColorFilter(e.target.value)}
            className="px-3 py-1.5 bg-[#0b1838] border border-[#1e3a6e] rounded-lg text-xs font-bold text-white focus:outline-none cursor-pointer"
          >
            <option value="all">{isUz ? 'Barcha ranglar' : 'Все цвета'} ({folderRowsAll.length})</option>
            {folderColorsList.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          {folderViewMode === 'cards' && (
            <div className="flex items-center gap-1 flex-wrap bg-[#0b1838] border border-[#1e3a6e] rounded-lg p-1">
              <button
                type="button"
                onClick={() => setInsideStageFilter('all')}
                className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                  insideStageFilter === 'all' ? 'bg-cyan-500 text-slate-950 font-black' : 'text-slate-300 hover:text-white'
                }`}
              >
                {isUz ? 'Barcha bosqichlar' : 'Все этапы'}
              </button>
              {STAGES.map(st => (
                <button
                  key={`flt-st-${st.key}`}
                  type="button"
                  onClick={() => setInsideStageFilter(st.key)}
                  className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                    insideStageFilter === st.key ? 'bg-amber-400 text-slate-950 font-black' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {isUz ? st.uz : st.ru}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mode 1: 5-Stage Ctrl+V Excel Grid inside the Folder */}
      {folderViewMode === 'excel5' ? (
        <OrdersExcelGrid
          resetScopeKey={openedOrderNo || ''}
          rows={visibleFolderRows}
          sizeMatrices={sizeMatrices}
          monthsList={monthsList}
          brandsList={brandsList}
          selectedRowId={selectedExcelRowId || visibleFolderRows[0]?.id || ''}
          onSelectRow={setSelectedExcelRowId}
          onUpdateRowField={onUpdateRowField}
          onUpdateSizeCell={onUpdateSizeCell}
          onUpdateDefect={onUpdateDefect}
          onAddBlankExcelRow={(sizes, cloneFrom) =>
            onAddBlankExcelRow
              ? onAddBlankExcelRow(sizes, cloneFrom || firstRow)
              : ''
          }
          onBulkPasteCells={onBulkPasteCells || (() => {})}
          onStructuredExcelPaste={onStructuredExcelPaste || (() => {})}
          onOpenPhotoForRow={onOpenPhotoForRow || (() => {})}
          onRequestDeleteRow={onRequestDeleteRow}
          onExportActivePdf={() =>
            handleExportFolderReportPdf(
              visibleFolderRows,
              `${isUz ? 'ZAKAZ HISOBOTI' : 'ОТЧЁТ ПО ЗАКАЗУ'}: ${openedOrderNo}`,
              `Zakaz_${openedOrderNo}_${new Date().toISOString().split('T')[0]}.pdf`
            )
          }
          onOpenExcelPasteTab={() => onStructuredExcelPaste?.([])}
          onExportSelectedToGoogleSheets={onExportSelectedToGoogleSheets}
          isExportingToSheets={isExportingToSheets}
          initialSelectedStages={ALL_FIVE_STAGES}
          hideArchiveToggle={true}
          modelImages={modelImages}
          hasUnsavedChanges={hasUnsavedChanges}
          lastSavedAt={null}
          onNotice={onNotice}
          lang={lang}
        />
      ) : (
        /* Mode 2: Individual Editable Color Cards inside the Order Folder */
        <div className="space-y-4">
          {visibleFolderRows.map((row, idx) => {
            const mat = sizeMatrices[row.id];
            const populatedCardSizes = getPopulatedSizes(mat);
            const manualCardSizes = cardManualSizes[row.id] || [];
            const sizes = Array.from(new Set([...populatedCardSizes, ...manualCardSizes]));
            const activeStages = insideStageFilter === 'all' ? STAGES : STAGES.filter(s => s.key === insideStageFilter);

            const diffCutDist = (row.qtyCut || 0) - (row.qtyDistribution || 0);
            const diffDistSew = (row.qtyDistribution || 0) - (row.qtySewing || 0);
            const diffSewPack1 = (row.qtySewing || 0) - (row.qtyPackaging || 0);
            const totalPack = (row.qtyPackaging || 0) + (row.qtyDefect || 0);
            const diffSewTotal = (row.qtySewing || 0) - totalPack;

            return (
              <div
                key={`fld-row-${row.id}`}
                className="bg-[#0b1838]/95 border border-[#1e3a6e] rounded-2xl p-4 shadow-xl space-y-3"
              >
                {/* Color Header + Meta Inputs + Individual Color PDF */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1e3a6e]/80">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono font-black text-amber-300 px-2 py-0.5 bg-[#060f28] rounded border border-[#1e3a6e]">
                      #{idx + 1}
                    </span>
                    <input
                      type="text"
                      list="folder-color-suggestions"
                      value={row.color}
                      onChange={e => onUpdateRowField(row.id, 'color', e.target.value)}
                      placeholder={isUz ? 'Rang nomi...' : 'Цвет...'}
                      className="px-2.5 py-1 bg-[#060f28] border border-cyan-500/40 rounded-lg text-xs font-black text-white w-36 focus:outline-none focus:border-amber-400"
                    />
                    <input
                      type="text"
                      value={row.colorCode || ''}
                      onChange={e => onUpdateRowField(row.id, 'colorCode', e.target.value)}
                      placeholder={isUz ? 'Artikul' : 'Артикул'}
                      className="px-2.5 py-1 bg-[#060f28] border border-[#1e3a6e] rounded-lg text-xs font-mono text-slate-200 w-28 focus:outline-none"
                    />
                    <select
                      value={row.rost || ''}
                      onChange={e => onUpdateRowField(row.id, 'rost', e.target.value)}
                      className="px-2 py-1 bg-[#060f28] border border-[#1e3a6e] rounded-lg text-xs text-slate-200 focus:outline-none cursor-pointer"
                    >
                      <option value="">{isUz ? 'Rost' : 'Рост'}</option>
                      {ROST_OPTIONS.map(ro => (
                        <option key={ro} value={ro}>
                          {ro}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      list="folder-months-suggestions"
                      value={row.month}
                      onChange={e => onUpdateRowField(row.id, 'month', e.target.value)}
                      onBlur={e => {
                        const formatted = e.target.value.trim() ? formatMonthLabel(e.target.value) : '';
                        if (formatted !== row.month) {
                          onUpdateRowField(row.id, 'month', formatted);
                        }
                      }}
                      placeholder="01/27"
                      className="px-2 py-1 bg-[#060f28] border border-[#1e3a6e] rounded-lg text-xs text-cyan-200 font-bold w-32 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                    />
                    <input
                      type="text"
                      value={row.model}
                      onChange={e => onUpdateRowField(row.id, 'model', e.target.value)}
                      placeholder={isUz ? 'Model' : 'Модель'}
                      className="px-2.5 py-1 bg-[#060f28] border border-[#1e3a6e] rounded-lg text-xs text-slate-200 w-40 focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1">
                      <Ruler className="w-3.5 h-3.5 text-amber-400" />
                      <select
                        value=""
                        onChange={e => {
                          const val = e.target.value;
                          if (val && val !== 'custom') {
                            const pKey = val as Exclude<SizePresetId, 'custom'>;
                            setCardManualSizes(prev => ({
                              ...prev,
                              [row.id]: Array.from(new Set([...(prev[row.id] || []), ...SIZE_PRESETS[pKey].sizes]))
                            }));
                            onChangeSizePreset(row.id, pKey);
                          }
                        }}
                        className="px-2 py-1 bg-[#060f28] border border-[#1e3a6e] rounded-lg text-[11px] font-bold text-amber-200 focus:outline-none cursor-pointer"
                      >
                        <option value="">{isUz ? '+ Razmer setkasi' : '+ Сетка размеров'}</option>
                        {Object.entries(SIZE_PRESETS).map(([k, p]) => (
                          <option key={k} value={k}>
                            {p.shortLabel}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        handleExportFolderReportPdf(
                          [row],
                          `${row.orderNo} — ${row.color || (isUz ? 'Rangsiz' : 'Без цвета')}`,
                          `Zakaz_${row.orderNo}_${row.color || 'color'}_${new Date().toISOString().split('T')[0]}.pdf`
                        )
                      }
                      className="px-2.5 py-1 bg-rose-600/90 hover:bg-rose-500 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FileText className="w-3 h-3" />
                      <span>{isUz ? 'Rang PDF' : 'PDF цвета'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRequestDeleteRow(row)}
                      className="px-2.5 py-1 bg-rose-950/90 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-500/40 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{isUz ? "Rangni o'chirish" : 'Удалить цвет'}</span>
                    </button>
                  </div>
                </div>

                {/* Editable Size Matrix Grid for this Color */}
                <div className="overflow-x-auto bg-[#060f28] rounded-xl border border-[#1e3a6e]">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0d1f47] text-cyan-200 border-b border-[#1e3a6e]">
                        <th className="py-2 px-3 text-left font-black min-w-[125px]">
                          {isUz ? 'Bosqich' : 'Этап'}
                        </th>
                        {sizes.map(sz => {
                          const isUnusedSize = !populatedCardSizes.includes(sz);
                          return (
                            <th key={`fh-${row.id}-${sz}`} className="relative py-2 px-1.5 text-center font-mono text-amber-300 min-w-[60px]">
                              <span>{sz}</span>
                              {isUnusedSize && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCardManualSizes(prev => ({
                                      ...prev,
                                      [row.id]: (prev[row.id] || []).filter(item => item !== sz)
                                    }))
                                  }
                                  className="ml-1 inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white text-[9px] cursor-pointer"
                                  title={isUz ? `${sz} olib tashlash` : `Убрать ${sz}`}
                                >
                                  ×
                                </button>
                              )}
                            </th>
                          );
                        })}
                        <th className="py-2 px-2 text-center bg-[#091636] min-w-[90px]">
                          <div className="flex items-center gap-1 justify-center">
                            <input
                              type="text"
                              value={customSizeInputs[row.id] || ''}
                              onChange={e => setCustomSizeInputs(prev => ({ ...prev, [row.id]: e.target.value }))}
                              onKeyDown={e => {
                                const val = (customSizeInputs[row.id] || '').trim().toUpperCase();
                                if (e.key === 'Enter' && val) {
                                  setCardManualSizes(prev => ({
                                    ...prev,
                                    [row.id]: Array.from(new Set([...(prev[row.id] || []), val]))
                                  }));
                                  onAddSizeColumn(row.id, val);
                                  setCustomSizeInputs(prev => ({ ...prev, [row.id]: '' }));
                                }
                              }}
                              placeholder={isUz ? '+ razmer' : '+ размер'}
                              className="w-14 px-1 py-0.5 bg-[#060f28] border border-slate-700 rounded text-[10px] text-white text-center"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const val = (customSizeInputs[row.id] || '').trim().toUpperCase();
                                if (val) {
                                  setCardManualSizes(prev => ({
                                    ...prev,
                                    [row.id]: Array.from(new Set([...(prev[row.id] || []), val]))
                                  }));
                                  onAddSizeColumn(row.id, val);
                                  setCustomSizeInputs(prev => ({ ...prev, [row.id]: '' }));
                                }
                              }}
                              className="p-0.5 bg-amber-400 text-slate-950 rounded font-black text-[10px] cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </th>
                        <th className="py-2 px-3 text-right font-black bg-[#122658] text-white min-w-[78px]">
                          {isUz ? 'JAMI' : 'ВСЕГО'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="font-mono tabular-nums divide-y divide-[#1a2f5d]/70">
                      {activeStages.map(st => {
                        let sum = 0;
                        sizes.forEach(sz => {
                          sum += Number(mat?.values?.[sz]?.[st.key]) || 0;
                        });
                        return (
                          <tr key={`fr-${row.id}-${st.key}`} className="hover:bg-[#0d1f47]/60">
                            <td className={`py-1.5 px-3 font-sans font-bold ${st.tone}`}>
                              {isUz ? st.uz : st.ru}
                            </td>
                            {sizes.map(sz => {
                              const val = Number(mat?.values?.[sz]?.[st.key]) || 0;
                              return (
                                <td key={`fc-${row.id}-${st.key}-${sz}`} className="p-1">
                                  <input
                                    type="number"
                                    min={0}
                                    value={val === 0 ? '' : val}
                                    placeholder="0"
                                    onChange={e => onUpdateSizeCell(row.id, sz, st.key, e.target.value)}
                                    className="w-full px-1.5 py-1 bg-[#0b1838] focus:bg-[#132554] border border-[#1e3a6e]/80 focus:border-amber-400 rounded text-right text-white font-mono text-xs focus:outline-none"
                                  />
                                </td>
                              );
                            })}
                            <td className="p-1"></td>
                            <td className="py-1.5 px-3 text-right font-black text-amber-300 bg-[#0d1f47]/60">
                              {fmtInt(sum)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Bottom Bar per Color */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start pt-1">
                  <div className="lg:col-span-4 grid grid-cols-3 gap-2">
                    <div className="bg-[#060f28] border border-rose-500/40 rounded-xl p-2">
                      <label className="text-[10px] font-bold text-rose-300 block mb-1">
                        {isUz ? 'Brak (dona)' : 'Брак (шт)'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={row.qtyDefect === 0 ? '' : row.qtyDefect}
                        placeholder="0"
                        onChange={e => onUpdateDefect(row.id, e.target.value)}
                        className="w-full px-2 py-1 bg-[#0b1838] border border-rose-500/30 rounded text-right font-mono font-black text-rose-300 text-xs focus:outline-none focus:border-rose-400"
                      />
                    </div>
                    <div className="bg-[#060f28] border border-amber-500/40 rounded-xl p-2">
                      <label className="text-[10px] font-bold text-amber-300 block mb-1">
                        {isUz ? "Jo'natildi (dona)" : 'Отгружено (шт)'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={row.qtyShipped === 0 ? '' : row.qtyShipped}
                        placeholder="0"
                        onChange={e => onUpdateRowField(row.id, 'qtyShipped', e.target.value)}
                        className="w-full px-2 py-1 bg-[#0b1838] border border-amber-500/30 rounded text-right font-mono font-black text-amber-300 text-xs focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="bg-[#060f28] border border-purple-500/40 rounded-xl p-2">
                      <span className="text-[10px] font-bold text-purple-300 block mb-1">
                        {isUz ? "Ombor qoldig'i" : 'Остаток склад'}
                      </span>
                      <div className="font-mono font-black text-sm text-white text-right pt-0.5 tabular-nums">
                        {fmtInt(row.qtyStock)}
                      </div>
                    </div>
                  </div>

                  <div className="lg:col-span-4 grid grid-cols-2 gap-1.5 text-[11px] bg-[#060f28] border border-[#1e3a6e] rounded-xl p-2 font-mono tabular-nums">
                    <div className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded bg-[#0b1838]">
                      <span className="text-slate-300 font-sans">{isUz ? 'Kroy−Taqs:' : 'Крой−Разд:'}</span>
                      <strong className={diffCutDist < 0 ? 'text-rose-400' : 'text-sky-300'}>{fmtInt(diffCutDist)}</strong>
                    </div>
                    <div className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded bg-[#0b1838]">
                      <span className="text-slate-300 font-sans">{isUz ? 'Taqs−Tik:' : 'Разд−Пош:'}</span>
                      <strong className={diffDistSew < 0 ? 'text-rose-400' : 'text-teal-300'}>{fmtInt(diffDistSew)}</strong>
                    </div>
                    <div className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded bg-[#0b1838]">
                      <span className="text-slate-300 font-sans">{isUz ? 'Tik−Qad(1s):' : 'Пош−Уп(1с):'}</span>
                      <strong className={diffSewPack1 < 0 ? 'text-rose-400' : 'text-emerald-300'}>{fmtInt(diffSewPack1)}</strong>
                    </div>
                    <div className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded bg-[#0b1838]">
                      <span className="text-slate-300 font-sans">{isUz ? 'Tik−(1s+Br):' : 'Пош−(1с+Бр):'}</span>
                      <strong className={diffSewTotal < 0 ? 'text-rose-400' : 'text-amber-300'}>{fmtInt(diffSewTotal)}</strong>
                    </div>
                  </div>

                  <div className="lg:col-span-4 bg-[#060f28] border border-[#1e3a6e] rounded-xl p-2">
                    <label className="text-[10px] font-bold text-cyan-300 flex items-center gap-1 mb-1">
                      <MessageSquare className="w-3 h-3" />
                      <span>{isUz ? 'Izoh' : 'Примечание'}</span>
                    </label>
                    <input
                      type="text"
                      value={row.notes || ''}
                      onChange={e => onUpdateRowField(row.id, 'notes', e.target.value)}
                      placeholder={isUz ? "O'zgarishlar haqida izoh yozing..." : 'Комментарий по изменениям...'}
                      className="w-full px-2.5 py-1 bg-[#0b1838] border border-[#1e3a6e] rounded text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>
              </div>
            );
          })}

          <datalist id="folder-color-suggestions">
            {COMMON_COLORS.map(c => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <datalist id="folder-months-suggestions">
            {availableMonths.map(m => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>
      )}
    </div>
  );
}
