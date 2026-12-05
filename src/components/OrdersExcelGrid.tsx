import React, { useState, useMemo, useRef, useEffect } from 'react';
import * as XLSX from 'xlsx';
import {
  Plus,
  Search,
  X,
  Trash2,
  CopyPlus,
  Image as ImageIcon,
  ClipboardPaste,
  FileText,
  FileSpreadsheet,
  CheckCircle2,
  Table as TableIcon,
  Sparkles,
  Archive,
  Eraser,
  Check,
  Layers
} from 'lucide-react';
import {
  FactoryLedgerRow,
  OrderSizeMatrix,
  SizeCellValues,
  SizePresetId,
  SIZE_PRESETS,
  COMMON_COLORS,
  ROST_OPTIONS,
  getPopulatedSizes
} from '../lib/ordersSizeStore';
import { parseClipboardToGrid } from '../lib/excelPasteParser';
import { formatMonthLabel, previewFormattedMonth } from '../lib/monthFormatter';
import { Language } from '../locales';

interface OrdersExcelGridProps {
  rows: FactoryLedgerRow[];
  savedOrdersCount?: number;
  showSavedArchive?: boolean;
  onToggleShowSavedArchive?: () => void;
  onClearEntrySheet?: () => void;
  sizeMatrices: Record<string, OrderSizeMatrix>;
  monthsList: string[];
  brandsList: string[];
  selectedRowId: string;
  onSelectRow: (rowId: string) => void;
  onUpdateRowField: (
    rowId: string,
    field: 'brand' | 'orderNo' | 'model' | 'color' | 'colorCode' | 'rost' | 'month' | 'notes' | 'qtyShipped',
    rawVal: string
  ) => void;
  onUpdateSizeCell: (rowId: string, sizeName: string, stage: keyof SizeCellValues, rawVal: string) => void;
  onUpdateDefect: (rowId: string, rawVal: string) => void;
  onAddBlankExcelRow: (sizes: string[], cloneFromRow?: FactoryLedgerRow) => string;
  onBulkPasteCells: (
    startRowIdx: number,
    startColIdx: number,
    visibleRows: FactoryLedgerRow[],
    colKeys: ExcelColumnDef[],
    stage: keyof SizeCellValues,
    pastedGrid: string[][],
    defaultSizes: string[],
    subRowTargets?: Array<{ row: FactoryLedgerRow; stage: keyof SizeCellValues }>
  ) => void;
  onStructuredExcelPaste: (parsedGrid: string[][]) => void;
  onOpenPhotoForRow: (rowId: string) => void;
  onRequestDeleteRow: (row: FactoryLedgerRow) => void;
  onExportActivePdf: () => void;
  onOpenExcelPasteTab: () => void;
  onExportSelectedToGoogleSheets?: (
    selectedRows: FactoryLedgerRow[],
    titleSuffix?: string,
    stages?: Array<keyof SizeCellValues>,
    sizes?: string[]
  ) => void;
  isExportingToSheets?: boolean;
  initialSelectedStages?: Array<keyof SizeCellValues>;
  hideArchiveToggle?: boolean;
  resetScopeKey?: string;
  modelImages: Record<string, string>;
  hasUnsavedChanges: boolean;
  lastSavedAt: string | null;
  onNotice: (msg: string) => void;
  lang: Language;
}

export interface ExcelColumnDef {
  key: string;
  kind: 'meta' | 'size' | 'defect' | 'shipped' | 'notes';
  label: string;
  sizeName?: string;
}

const STAGE_TABS: Array<{
  id: keyof SizeCellValues;
  labelRu: string;
  labelUz: string;
  badgeCls: string;
  colHdrCls: string;
  totalCls: string;
  rowTintCls: string;
}> = [
  {
    id: 'order',
    labelRu: 'Заказ',
    labelUz: 'Zakaz',
    badgeCls: 'bg-indigo-600 text-white border-indigo-400',
    colHdrCls: 'bg-indigo-950/90 text-indigo-200',
    totalCls: 'bg-indigo-950/75 text-indigo-200',
    rowTintCls: 'bg-indigo-950/20'
  },
  {
    id: 'cut',
    labelRu: 'Крой',
    labelUz: 'Bichuv',
    badgeCls: 'bg-sky-600 text-white border-sky-400',
    colHdrCls: 'bg-sky-950/90 text-sky-200',
    totalCls: 'bg-sky-950/75 text-sky-200',
    rowTintCls: 'bg-sky-950/20'
  },
  {
    id: 'dist',
    labelRu: 'Раздача',
    labelUz: 'Tarqatish',
    badgeCls: 'bg-amber-500 text-slate-950 border-amber-300',
    colHdrCls: 'bg-amber-950/90 text-amber-200',
    totalCls: 'bg-amber-950/75 text-amber-200',
    rowTintCls: 'bg-amber-950/20'
  },
  {
    id: 'sew',
    labelRu: 'Пошив',
    labelUz: 'Tikuv',
    badgeCls: 'bg-purple-600 text-white border-purple-400',
    colHdrCls: 'bg-purple-950/90 text-purple-200',
    totalCls: 'bg-purple-950/75 text-purple-200',
    rowTintCls: 'bg-purple-950/20'
  },
  {
    id: 'pack',
    labelRu: 'Упаковка',
    labelUz: 'Qadoqlash',
    badgeCls: 'bg-emerald-600 text-white border-emerald-400',
    colHdrCls: 'bg-emerald-950/90 text-emerald-200',
    totalCls: 'bg-emerald-950/75 text-emerald-200',
    rowTintCls: 'bg-emerald-950/20'
  }
];

function getExcelColLetter(idx: number): string {
  let s = '';
  let n = idx;
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

const STAGE_ORDER: Array<keyof SizeCellValues> = ['order', 'cut', 'dist', 'sew', 'pack'];

export default function OrdersExcelGrid({
  rows,
  savedOrdersCount = 0,
  showSavedArchive = false,
  onToggleShowSavedArchive,
  onClearEntrySheet,
  sizeMatrices,
  monthsList,
  brandsList,
  selectedRowId,
  onSelectRow,
  onUpdateRowField,
  onUpdateSizeCell,
  onUpdateDefect,
  onAddBlankExcelRow,
  onBulkPasteCells,
  onStructuredExcelPaste,
  onOpenPhotoForRow,
  onRequestDeleteRow,
  onExportActivePdf,
  onOpenExcelPasteTab,
  onExportSelectedToGoogleSheets,
  isExportingToSheets = false,
  initialSelectedStages,
  hideArchiveToggle = false,
  resetScopeKey,
  modelImages,
  hasUnsavedChanges,
  lastSavedAt,
  onNotice,
  lang
}: OrdersExcelGridProps) {
  const isUz = lang === 'uz';
  const [selectedStages, setSelectedStages] = useState<Array<keyof SizeCellValues>>(() =>
    initialSelectedStages && initialSelectedStages.length > 0 ? initialSelectedStages : ['order']
  );
  const activeStage: keyof SizeCellValues = selectedStages[0] || 'order';
  const isMultiStage = selectedStages.length > 1;
  const allStagesSelected = selectedStages.length === STAGE_ORDER.length;

  const [selectedPresets, setSelectedPresets] = useState<Array<Exclude<SizePresetId, 'custom'>>>([]);
  const [manualAddedSizes, setManualAddedSizes] = useState<string[]>([]);
  const [newSizeDraft, setNewSizeDraft] = useState<string>('');
  const customSizeInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedPresets([]);
    setManualAddedSizes([]);
  }, [resetScopeKey]);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [activeCellCoord, setActiveCellCoord] = useState<{ r: number; c: number } | null>(null);
  const [anchorCell, setAnchorCell] = useState<{ r: number; c: number } | null>(null);
  const [rangeEndCell, setRangeEndCell] = useState<{ r: number; c: number } | null>(null);
  const [colorDropdown, setColorDropdown] = useState<{
    rowId: string;
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const isDraggingRef = useRef<boolean>(false);
  const suppressFocusResetRef = useRef<boolean>(false);
  const manualCaretRef = useRef<boolean>(false);
  const [monthDraft, setMonthDraft] = useState<{ rowId: string; value: string } | null>(null);
  const cancelMonthEscapeRef = useRef<boolean>(false);

  const commitMonthDraft = (rowId: string, rawOverride?: string) => {
    const raw = rawOverride !== undefined
      ? rawOverride
      : monthDraft?.rowId === rowId
      ? monthDraft.value
      : undefined;
    setMonthDraft(prev => (prev?.rowId === rowId ? null : prev));
    if (raw === undefined) return;
    const trimmed = raw.trim();
    const formatted = trimmed ? formatMonthLabel(trimmed) : '';
    onUpdateRowField(rowId, 'month', formatted);
  };

  useEffect(() => {
    const onWinMouseUp = () => {
      isDraggingRef.current = false;
    };
    const onWinResize = () => setColorDropdown(null);
    window.addEventListener('mouseup', onWinMouseUp);
    window.addEventListener('resize', onWinResize);
    return () => {
      window.removeEventListener('mouseup', onWinMouseUp);
      window.removeEventListener('resize', onWinResize);
    };
  }, []);

  const toggleStageSelection = (stageId: keyof SizeCellValues) => {
    setSelectedStages(prev => {
      const exists = prev.includes(stageId);
      if (exists) {
        if (prev.length === 1) return prev;
        return STAGE_ORDER.filter(s => s !== stageId && prev.includes(s));
      }
      return STAGE_ORDER.filter(s => s === stageId || prev.includes(s));
    });
  };

  const isolateStage = (stageId: keyof SizeCellValues) => {
    setSelectedStages([stageId]);
  };

  const toggleAllStages = () => {
    setSelectedStages(prev => (prev.length === STAGE_ORDER.length ? ['order'] : [...STAGE_ORDER]));
  };

  // Стабильный ID для пустой стартовой строки, чтобы при первом нажатии фокус не сбрасывался
  const [blankStarterId, setBlankStarterId] = useState<string>(
    () => `ord-new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );

  useEffect(() => {
    if (rows.some(r => r.id === blankStarterId)) {
      setBlankStarterId(`ord-new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    }
  }, [rows, blankStarterId]);

  const starterBlankRow = useMemo<FactoryLedgerRow>(
    () => ({
      id: blankStarterId,
      brand: '',
      orderNo: '',
      model: '',
      color: '',
      colorCode: '',
      rost: '',
      qtyOrder: 0,
      qtyCut: 0,
      qtyDistribution: 0,
      qtySewing: 0,
      qtyPackaging: 0,
      qtyDefect: 0,
      qtyTotalPack: 0,
      difference: 0,
      qtyShipped: 0,
      qtyStock: 0,
      percent: 0,
      month: '',
      notes: ''
    }),
    [blankStarterId]
  );

  const filteredRows = useMemo(() => {
    if (rows.length === 0 && !showSavedArchive && !searchTerm.trim() && monthFilter === 'all' && brandFilter === 'all') {
      return [starterBlankRow];
    }
    const q = searchTerm.trim().toLowerCase();
    return rows.filter(r => {
      if (monthFilter !== 'all' && r.month !== monthFilter) return false;
      if (brandFilter !== 'all' && (r.brand || '') !== brandFilter) return false;
      if (q) {
        const hay = `${r.orderNo} ${r.model} ${r.color} ${r.colorCode || ''} ${r.brand || ''} ${r.rost || ''} ${r.month}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, showSavedArchive, searchTerm, monthFilter, brandFilter, starterBlankRow]);

  // Show strictly populated sizes (>0 in visible rows) + sizes explicitly selected/added by user
  const visibleSizes = useMemo(() => {
    const extraSet = new Set<string>();
    filteredRows.forEach(r => {
      const m = sizeMatrices[r.id];
      if (!m) return;
      getPopulatedSizes(m).forEach(sz => {
        if (!extraSet.has(sz)) extraSet.add(sz);
      });
    });
    manualAddedSizes.forEach(s => {
      const clean = s.trim();
      if (clean && !extraSet.has(clean)) extraSet.add(clean);
    });
    return Array.from(extraSet);
  }, [manualAddedSizes, filteredRows, sizeMatrices]);

  const togglePresetSizes = (pKey: Exclude<SizePresetId, 'custom'>) => {
    const isAlready = selectedPresets.includes(pKey);
    const nextPresets = isAlready
      ? selectedPresets.filter(k => k !== pKey)
      : [...selectedPresets, pKey];
    setSelectedPresets(nextPresets);

    if (isAlready) {
      const stillInOtherPresets = new Set<string>();
      nextPresets.forEach(k => SIZE_PRESETS[k].sizes.forEach(sz => stillInOtherPresets.add(sz)));
      const targetSet = new Set(SIZE_PRESETS[pKey].sizes);
      setManualAddedSizes(prev => prev.filter(sz => !targetSet.has(sz) || stillInOtherPresets.has(sz)));
    } else {
      setManualAddedSizes(prev => {
        const s = new Set(prev);
        SIZE_PRESETS[pKey].sizes.forEach(sz => s.add(sz));
        return Array.from(s);
      });
    }
  };

  const handleDismissSingleSize = (sz: string) => {
    setManualAddedSizes(prev => prev.filter(item => item !== sz));
    setSelectedPresets(prev =>
      prev.filter(pKey => !SIZE_PRESETS[pKey].sizes.includes(sz))
    );
  };

  const handleClearUnusedZeroSizes = () => {
    setSelectedPresets([]);
    setManualAddedSizes([]);
    onNotice(
      isUz
        ? "Qiymati 0 bo'lgan bo'sh razmer ustunlari yashirildi"
        : 'Пустые столбцы размеров (0) скрыты'
    );
  };

  const editableColumns = useMemo<ExcelColumnDef[]>(() => {
    const metaCols: ExcelColumnDef[] = [
      { key: 'month', kind: 'meta', label: isUz ? 'Oy' : 'Месяц' },
      { key: 'brand', kind: 'meta', label: isUz ? 'Brend' : 'Бренд' },
      { key: 'orderNo', kind: 'meta', label: isUz ? 'Zakaz №' : 'Заказ №' },
      { key: 'model', kind: 'meta', label: isUz ? 'Model' : 'Модель' },
      { key: 'color', kind: 'meta', label: isUz ? 'Rang' : 'Цвет' },
      { key: 'colorCode', kind: 'meta', label: isUz ? 'Artikul' : 'Артикул' },
      { key: 'rost', kind: 'meta', label: isUz ? 'Rost' : 'Рост' }
    ];
    const sizeCols: ExcelColumnDef[] = visibleSizes.map(sz => ({
      key: `sz:${sz}`,
      kind: 'size',
      label: sz,
      sizeName: sz
    }));
    const tailCols: ExcelColumnDef[] = [
      { key: 'defect', kind: 'defect', label: isUz ? 'Brak' : 'Брак' },
      { key: 'qtyShipped', kind: 'shipped', label: isUz ? "Jo'nat." : 'Отгр.' },
      { key: 'notes', kind: 'notes', label: isUz ? 'Izoh' : 'Прим.' }
    ];
    return [...metaCols, ...sizeCols, ...tailCols];
  }, [visibleSizes, isUz]);

  const activeStageMeta = STAGE_TABS.find(s => s.id === activeStage) || STAGE_TABS[0];

  const displayedSubRows = useMemo(() => {
    const list: Array<{
      row: FactoryLedgerRow;
      orderIdx: number;
      stage: keyof SizeCellValues;
      stageSubIdx: number;
      isFirstSubRow: boolean;
      isLastSubRow: boolean;
      visualR: number;
    }> = [];
    let visualR = 0;
    filteredRows.forEach((row, orderIdx) => {
      selectedStages.forEach((st, stageSubIdx) => {
        list.push({
          row,
          orderIdx,
          stage: st,
          stageSubIdx,
          isFirstSubRow: stageSubIdx === 0,
          isLastSubRow: stageSubIdx === selectedStages.length - 1,
          visualR: visualR++
        });
      });
    });
    return list;
  }, [filteredRows, selectedStages]);

  const activeRowObj = useMemo(() => {
    return filteredRows.find(r => r.id === selectedRowId) || filteredRows[0] || null;
  }, [filteredRows, selectedRowId]);

  const totalsSummary = useMemo(() => {
    const sizeTotalsByStage = {} as Record<keyof SizeCellValues, Record<string, number>>;
    const stageGrandTotals = {} as Record<keyof SizeCellValues, number>;
    STAGE_ORDER.forEach(st => {
      sizeTotalsByStage[st] = {};
      visibleSizes.forEach(sz => {
        sizeTotalsByStage[st][sz] = 0;
      });
      stageGrandTotals[st] = 0;
    });

    let totalDefect = 0;
    let totalShipped = 0;
    let totalStock = 0;

    filteredRows.forEach(r => {
      const m = sizeMatrices[r.id];
      STAGE_ORDER.forEach(st => {
        visibleSizes.forEach(sz => {
          const v = Number(m?.values?.[sz]?.[st]) || 0;
          sizeTotalsByStage[st][sz] += v;
          stageGrandTotals[st] += v;
        });
      });
      totalDefect += r.qtyDefect || 0;
      totalShipped += r.qtyShipped || 0;
      totalStock += r.qtyStock || 0;
    });

    return {
      sizeTotals: sizeTotalsByStage[activeStage],
      stageGrandTotal: stageGrandTotals[activeStage],
      sizeTotalsByStage,
      stageGrandTotals,
      totalDefect,
      totalShipped,
      totalStock
    };
  }, [filteredRows, sizeMatrices, visibleSizes, activeStage]);

  const normRange = useMemo(() => {
    if (!anchorCell || !rangeEndCell) return null;
    return {
      minR: Math.min(anchorCell.r, rangeEndCell.r),
      maxR: Math.max(anchorCell.r, rangeEndCell.r),
      minC: Math.min(anchorCell.c, rangeEndCell.c),
      maxC: Math.max(anchorCell.c, rangeEndCell.c)
    };
  }, [anchorCell, rangeEndCell]);

  const selectedCellCount = normRange
    ? (normRange.maxR - normRange.minR + 1) * (normRange.maxC - normRange.minC + 1)
    : activeCellCoord
    ? 1
    : 0;

  const isCellInRange = (r: number, c: number) => {
    if (!normRange) return false;
    return r >= normRange.minR && r <= normRange.maxR && c >= normRange.minC && c <= normRange.maxC;
  };

  const getCellRawValue = (
    row: FactoryLedgerRow,
    colDef: ExcelColumnDef,
    stageForRow: keyof SizeCellValues = activeStage
  ): string => {
    if (colDef.kind === 'size' && colDef.sizeName) {
      const v = sizeMatrices[row.id]?.values?.[colDef.sizeName]?.[stageForRow] ?? 0;
      return v > 0 ? String(v) : '';
    }
    if (colDef.kind === 'defect') {
      const d = sizeMatrices[row.id]?.defect ?? row.qtyDefect ?? 0;
      return d > 0 ? String(d) : '';
    }
    if (colDef.kind === 'shipped') {
      return row.qtyShipped > 0 ? String(row.qtyShipped) : '';
    }
    if (colDef.kind === 'notes') {
      return row.notes || '';
    }
    switch (colDef.key) {
      case 'month':
        return row.month || '';
      case 'brand':
        return row.brand || '';
      case 'orderNo':
        return row.orderNo || '';
      case 'model':
        return row.model || '';
      case 'color':
        return row.color || '';
      case 'colorCode':
        return row.colorCode || '';
      case 'rost':
        return row.rost || '';
      default:
        return '';
    }
  };

  const setCellRawValue = (
    row: FactoryLedgerRow,
    colDef: ExcelColumnDef,
    val: string,
    stageForRow: keyof SizeCellValues = activeStage
  ) => {
    if (colDef.kind === 'size' && colDef.sizeName) {
      onUpdateSizeCell(row.id, colDef.sizeName, stageForRow, val);
    } else if (colDef.kind === 'defect') {
      onUpdateDefect(row.id, val);
    } else if (colDef.kind === 'shipped') {
      onUpdateRowField(row.id, 'qtyShipped', val);
    } else if (colDef.kind === 'notes') {
      onUpdateRowField(row.id, 'notes', val);
    } else if (
      colDef.key === 'month' ||
      colDef.key === 'brand' ||
      colDef.key === 'orderNo' ||
      colDef.key === 'model' ||
      colDef.key === 'color' ||
      colDef.key === 'colorCode' ||
      colDef.key === 'rost'
    ) {
      onUpdateRowField(row.id, colDef.key, val);
    }
  };

  const focusCell = (rIdx: number, cIdx: number, preserveRange = false, dirR: 1 | -1 = 1) => {
    const maxR = Math.max(0, displayedSubRows.length - 1);
    const clampedR = Math.max(0, Math.min(maxR, rIdx));
    const clampedC = Math.max(0, Math.min(editableColumns.length - 1, cIdx));

    let foundR = clampedR;
    let el = document.querySelector<HTMLInputElement>(
      `input[data-og-r="${foundR}"][data-og-c="${clampedC}"]`
    );

    if (!el && displayedSubRows.length > 0) {
      // Handle rowSpan meta/tail cells by stepping in movement direction, then opposite if at boundary
      for (let step = 1; step <= selectedStages.length; step++) {
        const probe = clampedR + step * dirR;
        if (probe >= 0 && probe <= maxR) {
          const cand = document.querySelector<HTMLInputElement>(
            `input[data-og-r="${probe}"][data-og-c="${clampedC}"]`
          );
          if (cand) {
            el = cand;
            foundR = probe;
            break;
          }
        }
      }
      if (!el) {
        for (let step = 1; step <= selectedStages.length; step++) {
          const probe = clampedR - step * dirR;
          if (probe >= 0 && probe <= maxR) {
            const cand = document.querySelector<HTMLInputElement>(
              `input[data-og-r="${probe}"][data-og-c="${clampedC}"]`
            );
            if (cand) {
              el = cand;
              foundR = probe;
              break;
            }
          }
        }
      }
    }

    if (el) {
      if (preserveRange) {
        suppressFocusResetRef.current = true;
        setRangeEndCell({ r: foundR, c: clampedC });
      } else {
        setAnchorCell({ r: foundR, c: clampedC });
        setRangeEndCell({ r: foundR, c: clampedC });
      }
      setActiveCellCoord({ r: foundR, c: clampedC });
      el.focus();
      if (!preserveRange) {
        el.select();
      }
    }
  };

  const handleAddInlineRow = (cloneSource?: FactoryLedgerRow) => {
    const newId = onAddBlankExcelRow(visibleSizes, cloneSource);
    onSelectRow(newId);
    setTimeout(() => {
      const targetEl = document.querySelector<HTMLInputElement>(`input[data-row-id="${newId}"][data-col-key="orderNo"]`);
      if (targetEl) {
        const r = Number(targetEl.dataset.ogR ?? 0);
        const c = Number(targetEl.dataset.ogC ?? 2);
        setActiveCellCoord({ r, c });
        setAnchorCell({ r, c });
        setRangeEndCell({ r, c });
        targetEl.focus();
        targetEl.select();
      }
    }, 30);
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rIdx: number,
    cIdx: number
  ) => {
    const maxR = Math.max(0, displayedSubRows.length - 1);
    const maxC = editableColumns.length - 1;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      const currentSub = displayedSubRows[rIdx];
      if (editableColumns[cIdx]?.key === 'month' && currentSub && monthDraft?.rowId === currentSub.row.id) {
        commitMonthDraft(currentSub.row.id, monthDraft.value);
      }
      return;
    }

    // Multi-cell Copy (Ctrl+C / Cmd+C)
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && normRange && selectedCellCount > 1) {
      e.preventDefault();
      const lines: string[] = [];
      for (let r = normRange.minR; r <= normRange.maxR; r++) {
        const sub = displayedSubRows[r];
        if (!sub) continue;
        const cells: string[] = [];
        for (let c = normRange.minC; c <= normRange.maxC; c++) {
          const colDef = editableColumns[c];
          if (!colDef) {
            cells.push('');
          } else if (colDef.kind !== 'size' && !sub.isFirstSubRow) {
            cells.push('');
          } else {
            cells.push(getCellRawValue(sub.row, colDef, sub.stage));
          }
        }
        lines.push(cells.join('\t'));
      }
      const tsv = lines.join('\n');
      navigator.clipboard?.writeText(tsv).catch(() => {});
      onNotice(
        isUz
          ? `Nusxalandi: ${selectedCellCount} ta katak`
          : `Скопировано ячеек: ${selectedCellCount}`
      );
      return;
    }

    // Multi-cell Delete / Backspace
    if ((e.key === 'Delete' || e.key === 'Backspace') && normRange && selectedCellCount > 1) {
      e.preventDefault();
      for (let r = normRange.minR; r <= normRange.maxR; r++) {
        const sub = displayedSubRows[r];
        if (!sub) continue;
        for (let c = normRange.minC; c <= normRange.maxC; c++) {
          const colDef = editableColumns[c];
          if (!colDef) continue;
          if (colDef.kind === 'size' || sub.isFirstSubRow) {
            setCellRawValue(sub.row, colDef, '', sub.stage);
          }
        }
      }
      onNotice(
        isUz
          ? `Tozalandi: ${selectedCellCount} ta katak`
          : `Очищено ячеек: ${selectedCellCount}`
      );
      return;
    }

    // Shift + Arrow Excel Range Selection
    if (e.shiftKey && ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      const baseAnchor = anchorCell || { r: rIdx, c: cIdx };
      const curEnd = rangeEndCell || { r: rIdx, c: cIdx };
      let endR = curEnd.r;
      let endC = curEnd.c;
      let dir: 1 | -1 = 1;
      if (e.key === 'ArrowDown') {
        endR = Math.min(maxR, curEnd.r + 1);
        dir = 1;
      } else if (e.key === 'ArrowUp') {
        endR = Math.max(0, curEnd.r - 1);
        dir = -1;
      } else if (e.key === 'ArrowRight') {
        endC = Math.min(maxC, curEnd.c + 1);
      } else if (e.key === 'ArrowLeft') {
        endC = Math.max(0, curEnd.c - 1);
      }

      manualCaretRef.current = false;
      setAnchorCell(baseAnchor);
      setRangeEndCell({ r: endR, c: endC });
      focusCell(endR, endC, true, dir);
      return;
    }

    let nextR = rIdx;
    let nextC = cIdx;
    let dirR: 1 | -1 = 1;

    if (e.key === 'F2') {
      e.preventDefault();
      manualCaretRef.current = true;
      const len = e.currentTarget.value.length;
      e.currentTarget.setSelectionRange(len, len);
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      if (colorDropdown) {
        setColorDropdown(null);
        return;
      }
      if (editableColumns[cIdx]?.key === 'month' && monthDraft) {
        cancelMonthEscapeRef.current = true;
        setMonthDraft(null);
      }
      manualCaretRef.current = false;
      e.currentTarget.blur();
      setActiveCellCoord(null);
      setAnchorCell(null);
      setRangeEndCell(null);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      setColorDropdown(null);
      const currentSub = displayedSubRows[rIdx];
      if (editableColumns[cIdx]?.key === 'month' && currentSub && monthDraft?.rowId === currentSub.row.id) {
        commitMonthDraft(currentSub.row.id, monthDraft.value);
      }
      if (e.shiftKey) {
        nextR = Math.max(0, rIdx - 1);
        dirR = -1;
      } else if (rIdx < maxR) {
        nextR = rIdx + 1;
        dirR = 1;
      } else {
        const newId = onAddBlankExcelRow(visibleSizes, undefined);
        onSelectRow(newId);
        setTimeout(() => {
          const el =
            document.querySelector<HTMLInputElement>(
              `input[data-row-id="${newId}"][data-og-c="${cIdx}"]`
            ) ||
            document.querySelector<HTMLInputElement>(
              `input[data-row-id="${newId}"][data-col-key="orderNo"]`
            );
          if (el) {
            const newR = Number(el.dataset.ogR ?? 0);
            const newC = Number(el.dataset.ogC ?? cIdx);
            setActiveCellCoord({ r: newR, c: newC });
            setAnchorCell({ r: newR, c: newC });
            setRangeEndCell({ r: newR, c: newC });
            el.focus();
            el.select();
          }
        }, 35);
        return;
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setColorDropdown(null);
      nextR = Math.min(maxR, rIdx + 1);
      dirR = 1;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setColorDropdown(null);
      nextR = Math.max(0, rIdx - 1);
      dirR = -1;
    } else if (e.key === 'Tab') {
      e.preventDefault();
      setColorDropdown(null);
      if (e.shiftKey) {
        if (cIdx > 0) nextC = cIdx - 1;
        else if (rIdx > 0) {
          nextR = rIdx - 1;
          nextC = maxC;
          dirR = -1;
        }
      } else {
        if (cIdx < maxC) nextC = cIdx + 1;
        else if (rIdx < maxR) {
          nextR = rIdx + 1;
          nextC = 0;
          dirR = 1;
        }
      }
    } else if (e.key === 'ArrowRight') {
      const selAll = e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === e.currentTarget.value.length;
      const atEnd = e.currentTarget.selectionStart === e.currentTarget.value.length;
      if (!manualCaretRef.current || selAll || atEnd) {
        e.preventDefault();
        setColorDropdown(null);
        if (cIdx < maxC) nextC = cIdx + 1;
        else if (rIdx < maxR) {
          nextR = rIdx + 1;
          nextC = 0;
          dirR = 1;
        }
      } else {
        return;
      }
    } else if (e.key === 'ArrowLeft') {
      const selAll = e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === e.currentTarget.value.length;
      const atStart = e.currentTarget.selectionStart === 0;
      if (!manualCaretRef.current || selAll || atStart) {
        e.preventDefault();
        setColorDropdown(null);
        if (cIdx > 0) nextC = cIdx - 1;
        else if (rIdx > 0) {
          nextR = rIdx - 1;
          nextC = maxC;
          dirR = -1;
        }
      } else {
        return;
      }
    } else {
      return;
    }

    const leavingSub = displayedSubRows[rIdx];
    if (editableColumns[cIdx]?.key === 'month' && leavingSub && monthDraft?.rowId === leavingSub.row.id) {
      commitMonthDraft(leavingSub.row.id, monthDraft.value);
    }
    manualCaretRef.current = false;
    focusCell(nextR, nextC, false, dirR);
  };

  const handleCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    rIdx: number,
    cIdx: number
  ) => {
    const html = e.clipboardData?.getData('text/html') || '';
    const text = e.clipboardData?.getData('text') || '';
    if (!text.includes('\t') && !text.includes('\n')) return;

    const parsedGrid = parseClipboardToGrid(html, text);
    if (parsedGrid.length === 0) return;

    // If pasted table contains multi-column header keywords (e.g. "Заказ", "Модель", "XS", "Упаковка"), open smart parser sheet
    const firstRowStr = (parsedGrid[0] || []).join(' ');
    const hasHeaderRow = /(заказ|модел|цвет|крой|разд|пошив|упак|этикет|xs|xl|всего)/i.test(firstRowStr);
    if (hasHeaderRow && parsedGrid.length >= 2) {
      e.preventDefault();
      onStructuredExcelPaste(parsedGrid);
      return;
    }

    e.preventDefault();
    const subRowTargets = displayedSubRows.map(s => ({ row: s.row, stage: s.stage }));
    onBulkPasteCells(
      rIdx,
      cIdx,
      filteredRows,
      editableColumns,
      displayedSubRows[rIdx]?.stage || activeStage,
      parsedGrid,
      visibleSizes,
      subRowTargets
    );
  };

  const handleAddCustomSize = () => {
    const clean = newSizeDraft.trim();
    if (!clean) return;
    if (!manualAddedSizes.includes(clean)) {
      setManualAddedSizes(prev => [...prev, clean]);
    }
    setNewSizeDraft('');
    onNotice(
      isUz
        ? `Razmer ustuni qo'shildi: «${clean}»`
        : `Добавлен столбец размера «${clean}»`
    );
  };

  const activeCellAddress =
    normRange && selectedCellCount > 1
      ? `${getExcelColLetter(normRange.minC)}${normRange.minR + 1}:${getExcelColLetter(normRange.maxC)}${normRange.maxR + 1}`
      : activeCellCoord
      ? `${getExcelColLetter(activeCellCoord.c)}${activeCellCoord.r + 1}`
      : 'A1';

  return (
    <div className="space-y-2.5 animate-fadeIn">
      <datalist id="excel-months-datalist">
        {monthsList.map(m => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <datalist id="excel-brands-datalist">
        {brandsList.map(b => (
          <option key={b} value={b} />
        ))}
      </datalist>
      <datalist id="excel-rost-datalist">
        {ROST_OPTIONS.map(ro => (
          <option key={ro} value={ro} />
        ))}
      </datalist>

      {/* Компактный выпадающий список цветов (небольшой по высоте и удобный для выбора) */}
      {colorDropdown && (() => {
        const targetRow = filteredRows.find(r => r.id === colorDropdown.rowId);
        const rawQuery = (targetRow?.color || '').trim().toLowerCase();
        const exactMatch = COMMON_COLORS.some(c => c.toLowerCase() === rawQuery);
        const filteredColors =
          !rawQuery || exactMatch
            ? COMMON_COLORS
            : COMMON_COLORS.filter(c => c.toLowerCase().includes(rawQuery));
        const optionsToShow = filteredColors.length > 0 ? filteredColors : COMMON_COLORS;
        return (
          <div
            style={{
              top: colorDropdown.top,
              left: colorDropdown.left,
              width: Math.max(138, Math.min(176, colorDropdown.width + 24))
            }}
            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl max-h-36 overflow-y-auto py-1 text-slate-100"
          >
            {optionsToShow.map(c => {
              const isSelected = (targetRow?.color || '').toLowerCase() === c.toLowerCase();
              return (
                <button
                  key={c}
                  type="button"
                  onMouseDown={e => {
                    e.preventDefault();
                    onUpdateRowField(colorDropdown.rowId, 'color', c);
                    setColorDropdown(null);
                  }}
                  className={`w-full px-2.5 py-1 text-left text-[11px] font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-600/30 text-indigo-200'
                      : 'hover:bg-slate-800 text-slate-200'
                  }`}
                >
                  <span className="truncate">{c}</span>
                  {isSelected && <Check className="w-3 h-3 text-cyan-400 shrink-0" />}
                </button>
              );
            })}
          </div>
        );
      })()}

      {/* ПАНЕЛЬ УПРАВЛЕНИЯ EXCEL-ТАБЛИЦЕЙ */}
      <div className="bg-slate-900/85 backdrop-blur-md border border-white/10 rounded-xl p-3 shadow-xl space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Этапы ввода (Все сразу или выборочно: Заказ / Крой / Раздача / Пошив / Упаковка) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-300 mr-0.5 flex items-center gap-1.5">
              <TableIcon className="w-3.5 h-3.5 text-emerald-400" />
              <span>{lang === 'uz' ? 'Bosqich:' : 'Этап ввода:'}</span>
            </span>

            <button
              type="button"
              onClick={toggleAllStages}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-black border cursor-pointer transition-all whitespace-nowrap flex items-center gap-1.5 ${
                allStagesSelected
                  ? 'bg-emerald-500 text-slate-950 border-emerald-300 shadow-md'
                  : 'bg-slate-950/90 text-emerald-300 border-emerald-700/60 hover:bg-slate-800 hover:border-emerald-400'
              }`}
              title={
                isUz
                  ? "Barcha bosqichlarni birdaniga kiritish uchun ochish/yopish"
                  : 'Включить или отключить ввод сразу по всем этапам'
              }
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{isUz ? 'Barchasi' : 'Все этапы'}</span>
            </button>

            {STAGE_TABS.map(st => {
              const isAct = selectedStages.includes(st.id);
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => toggleStageSelection(st.id)}
                  onDoubleClick={() => isolateStage(st.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-black border cursor-pointer transition-all whitespace-nowrap flex items-center gap-1.5 ${
                    isAct
                      ? `${st.badgeCls} shadow-md`
                      : 'bg-slate-950/90 text-slate-300 border-slate-700 hover:bg-slate-800 hover:text-white'
                  }`}
                  title={
                    isUz
                      ? 'Bosish — qo‘shish/olib tashlash • Ikki marta bosish — faqat shu bosqich'
                      : 'Клик — добавить/убрать этап • Двойной клик — только этот этап'
                  }
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center ${
                      isAct ? 'bg-white/25 border-white/60' : 'border-slate-600 bg-slate-900'
                    }`}
                  >
                    {isAct && <Check className="w-2.5 h-2.5" />}
                  </span>
                  <span>{lang === 'uz' ? st.labelUz : st.labelRu}</span>
                </button>
              );
            })}
          </div>

          {/* Кнопки быстрого добавления строк и экспорта */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleAddInlineRow()}
              className="px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-lg text-xs flex items-center gap-1.5 cursor-pointer shadow whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'uz' ? 'Yangi qator' : 'Добавить строку'}</span>
            </button>

            {activeRowObj && (
              <button
                type="button"
                onClick={() => handleAddInlineRow(activeRowObj)}
                className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title={isUz ? 'Tanlangan zakazga yangi rang / rost qo‘shish' : 'Добавить новый цвет / рост к выбранному заказу'}
              >
                <CopyPlus className="w-3.5 h-3.5" />
                <span>{isUz ? '+ Rang / rost' : '+ Цвет / рост'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenExcelPasteTab}
              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title={isUz ? 'Excel’dan murakkab jadvallarni joylash' : 'Мастер вставки сложных таблиц из Excel'}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>{isUz ? 'Ctrl+V varaq' : 'Ctrl+V лист'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const exportRows = filteredRows.filter(
                  r => (r.orderNo || '').trim() || (r.model || '').trim() || (r.brand || '').trim() || r.qtyOrder > 0
                );
                const rowsToExport = exportRows.length > 0 ? exportRows : filteredRows;
                if (rowsToExport.length === 0) {
                  onNotice(isUz ? "Eksport uchun qatorlar yo'q" : 'Нет строк для экспорта');
                  return;
                }
                const populatedForExport = visibleSizes.filter(sz =>
                  rowsToExport.some(r => {
                    const c = sizeMatrices[r.id]?.values?.[sz];
                    return Boolean(
                      c &&
                        ((Number(c.order) || 0) > 0 ||
                          (Number(c.cut) || 0) > 0 ||
                          (Number(c.dist) || 0) > 0 ||
                          (Number(c.sew) || 0) > 0 ||
                          (Number(c.pack) || 0) > 0)
                    );
                  })
                );
                const exportSizes = populatedForExport.length > 0 ? populatedForExport : visibleSizes;
                const header = [
                  '№',
                  isUz ? 'Oy' : 'Месяц',
                  isUz ? 'Brend' : 'Бренд',
                  isUz ? 'Zakaz №' : 'Заказ №',
                  isUz ? 'Model' : 'Модель',
                  isUz ? 'Rang' : 'Цвет',
                  isUz ? 'Artikul' : 'Артикул',
                  isUz ? 'Rost' : 'Рост',
                  isUz ? 'Bosqich' : 'Этап',
                  ...exportSizes,
                  isUz ? 'JAMI' : 'ВСЕГО',
                  isUz ? 'Brak' : 'Брак',
                  isUz ? "Jo'natilgan" : 'Отгр.',
                  isUz ? 'Qoldiq' : 'Остаток',
                  isUz ? 'Yopilgan %' : 'Закр %',
                  isUz ? 'Izoh' : 'Примечание'
                ];
                const aoa: Array<Array<string | number>> = [header];
                rowsToExport.forEach((row, idx) => {
                  const m = sizeMatrices[row.id];
                  selectedStages.forEach((st, sIdx) => {
                    const stMeta = STAGE_TABS.find(s => s.id === st) || STAGE_TABS[0];
                    const stageTotal = exportSizes.reduce(
                      (sum, sz) => sum + (Number(m?.values?.[sz]?.[st]) || 0),
                      0
                    );
                    aoa.push([
                      sIdx === 0 ? idx + 1 : '',
                      sIdx === 0 ? row.month || '' : '',
                      sIdx === 0 ? row.brand || '' : '',
                      sIdx === 0 ? row.orderNo || '' : '',
                      sIdx === 0 ? row.model || '' : '',
                      sIdx === 0 ? row.color || '' : '',
                      sIdx === 0 ? row.colorCode || '' : '',
                      sIdx === 0 ? row.rost || '' : '',
                      isUz ? stMeta.labelUz : stMeta.labelRu,
                      ...exportSizes.map(sz => Number(m?.values?.[sz]?.[st]) || 0),
                      stageTotal,
                      sIdx === 0 ? m?.defect ?? row.qtyDefect ?? 0 : '',
                      sIdx === 0 ? row.qtyShipped ?? 0 : '',
                      sIdx === 0 ? row.qtyStock ?? 0 : '',
                      sIdx === 0 ? `${row.percent ?? 0}%` : '',
                      sIdx === 0 ? row.notes || '' : ''
                    ]);
                  });
                });
                const ws = XLSX.utils.aoa_to_sheet(aoa);
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, ws, 'Orders');
                XLSX.writeFile(wb, `shogirt_orders_${new Date().toISOString().slice(0, 10)}.xlsx`);
                onNotice(
                  isUz
                    ? `Excel (.xlsx) yuklab olindi (${rowsToExport.length} qator)`
                    : `Экспорт Excel (.xlsx) выполнен (${rowsToExport.length} строк)`
                );
              }}
              className="px-2.5 py-1.5 bg-teal-600 hover:bg-teal-500 text-white font-bold rounded-lg text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title={isUz ? 'Jadvalni Excel (.xlsx) faylga yuklash' : 'Выгрузить таблицу в Excel (.xlsx)'}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>

            {onExportSelectedToGoogleSheets && (
              <button
                type="button"
                disabled={isExportingToSheets}
                onClick={() => {
                  const exportRows = filteredRows.filter(
                    r => (r.orderNo || '').trim() || (r.model || '').trim() || (r.brand || '').trim() || r.qtyOrder > 0
                  );
                  const rowsToExport = exportRows.length > 0 ? exportRows : filteredRows;
                  const populatedForExport = visibleSizes.filter(sz =>
                    rowsToExport.some(r => {
                      const c = sizeMatrices[r.id]?.values?.[sz];
                      return Boolean(
                        c &&
                          ((Number(c.order) || 0) > 0 ||
                            (Number(c.cut) || 0) > 0 ||
                            (Number(c.dist) || 0) > 0 ||
                            (Number(c.sew) || 0) > 0 ||
                            (Number(c.pack) || 0) > 0)
                      );
                    })
                  );
                  const exportSizes = populatedForExport.length > 0 ? populatedForExport : visibleSizes;
                  onExportSelectedToGoogleSheets(
                    rowsToExport,
                    undefined,
                    selectedStages,
                    exportSizes
                  );
                }}
                className="px-2.5 py-1.5 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-slate-950 font-black rounded-lg text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title={isUz ? 'Tanlangan jadvalni Google Sheets ga chiqarish' : 'Отправить выбранную таблицу в Google Sheets'}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{isExportingToSheets ? (isUz ? 'Yuklanmoqda...' : 'Экспорт...') : 'Sheets'}</span>
              </button>
            )}

            {activeRowObj && (
              <button
                type="button"
                onClick={onExportActivePdf}
                className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-lg text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title={isUz ? 'Tanlangan zakaz PDF faylini yuklab olish' : 'Скачать PDF выбранного заказа'}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
            )}
          </div>
        </div>

        {/* Строка выбора размерной сетки и фильтров */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-xs">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">
              {isUz ? 'Razmerlar:' : 'Размеры:'}
            </span>
            {(Object.keys(SIZE_PRESETS) as Exclude<SizePresetId, 'custom'>[]).map(pKey => {
              const isSelected = selectedPresets.includes(pKey);
              return (
                <button
                  key={pKey}
                  type="button"
                  onClick={() => togglePresetSizes(pKey)}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-cyan-500 text-slate-950 border-cyan-300 font-black'
                      : 'bg-slate-950 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                  title={
                    isSelected
                      ? isUz
                        ? "Bosish — bu setkani olib tashlash"
                        : 'Нажмите, чтобы убрать эту размерную сетку'
                      : isUz
                      ? "Bosish — ushbu razmerlarni qo'shish"
                      : 'Нажмите, чтобы добавить эти размеры'
                  }
                >
                  {SIZE_PRESETS[pKey].shortLabel}
                </button>
              );
            })}

            {(manualAddedSizes.length > 0 || selectedPresets.length > 0) && (
              <button
                type="button"
                onClick={handleClearUnusedZeroSizes}
                className="px-2 py-1 rounded-md text-[11px] font-bold border border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/30 cursor-pointer whitespace-nowrap"
                title={
                  isUz
                    ? "Ma'lumot kiritilmagan (0) razmer ustunlarini yashirish"
                    : 'Скрыть пустые размеры без введённых данных (0)'
                }
              >
                {isUz ? 'Faqat >0' : 'Только >0'}
              </button>
            )}

            <div className="flex items-center gap-1 pl-1.5">
              <input
                ref={customSizeInputRef}
                type="text"
                value={newSizeDraft}
                onChange={e => setNewSizeDraft(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleAddCustomSize();
                }}
                placeholder={isUz ? '+ razmer' : '+ размер'}
                className="w-20 px-2 py-1 bg-slate-950 border border-slate-700 rounded-md text-[11px] text-white font-mono focus:border-amber-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddCustomSize}
                className="px-2 py-1 bg-slate-800 hover:bg-amber-400 hover:text-slate-950 text-amber-300 border border-slate-700 rounded-md text-[11px] font-black cursor-pointer"
                title={isUz ? "Jadvalga yangi razmer ustuni qo'shish" : 'Добавить свой столбец размера в таблицу'}
              >
                +
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder={isUz ? 'Qidirish №, model, rang...' : 'Поиск №, модель, цвет...'}
                className="pl-7 pr-6 py-1 bg-slate-950 border border-slate-700 rounded-md text-[11px] text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none w-44"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <select
              value={monthFilter}
              onChange={e => setMonthFilter(e.target.value)}
              className="px-2 py-1 bg-slate-950 border border-slate-700 rounded-md text-[11px] text-cyan-300 font-bold focus:outline-none cursor-pointer"
            >
              <option value="all">{isUz ? 'Barcha oylar' : 'Все месяцы'}</option>
              {monthsList.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>

            <select
              value={brandFilter}
              onChange={e => setBrandFilter(e.target.value)}
              className="px-2 py-1 bg-slate-950 border border-slate-700 rounded-md text-[11px] text-indigo-300 font-bold focus:outline-none cursor-pointer"
            >
              <option value="all">{isUz ? 'Barcha brendlar' : 'Все бренды'}</option>
              {brandsList.map(b => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>

            {!hideArchiveToggle && rows.length > 0 && !showSavedArchive && onClearEntrySheet && (
              <button
                type="button"
                onClick={onClearEntrySheet}
                className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-600 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title={
                  isUz
                    ? "Yangi zakaz kiritish uchun varaqni tozalash (saqlanganlar bazada qoladi)"
                    : 'Очистить лист для ввода нового заказа (сохранённые заказы останутся в базе)'
                }
              >
                <Eraser className="w-3 h-3" />
                <span>{isUz ? 'Yangi toza jadval' : 'Чистый лист'}</span>
              </button>
            )}

            {!hideArchiveToggle && savedOrdersCount > 0 && onToggleShowSavedArchive && (
              <button
                type="button"
                onClick={onToggleShowSavedArchive}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold border flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  showSavedArchive
                    ? 'bg-amber-400 text-slate-950 border-amber-300 font-black'
                    : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'
                }`}
                title={
                  isUz
                    ? "Avval saqlangan zakazlarni ko'rsatish yoki yashirish"
                    : 'Показать или скрыть ранее сохранённые заказы'
                }
              >
                <Archive className="w-3 h-3" />
                <span>
                  {showSavedArchive
                    ? (isUz ? 'Yangi zakazlarga qaytish' : 'Скрыть старые')
                    : `${isUz ? 'Avvalgi zakazlar' : 'Старые заказы'} (${savedOrdersCount})`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {!hideArchiveToggle && rows.length === 0 && !showSavedArchive && savedOrdersCount > 0 && onToggleShowSavedArchive && (
        <div className="bg-slate-900 border border-slate-700/80 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-300">
            {isUz ? (
              <>
                Bazangizda <strong className="text-emerald-400 tabular-nums">{savedOrdersCount}</strong> ta saqlangan zakaz mavjud · Kiritish varag&apos;i yangi zakazlar uchun toza holatda
              </>
            ) : (
              <>
                В базе сохранено <strong className="text-emerald-400 tabular-nums">{savedOrdersCount}</strong> заказов · Лист ввода открыт чистым для новых записей
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onToggleShowSavedArchive}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-amber-300 font-semibold cursor-pointer whitespace-nowrap"
          >
            {isUz ? `Saqlanganlarni ko'rsatish (${savedOrdersCount})` : `Показать сохранённые (${savedOrdersCount})`}
          </button>
        </div>
      )}

      {/* ЛИСТ В СТИЛЕ MICROSOFT EXCEL (ЕДИНЫЙ ТЁМНЫЙ РЕЖИМ) */}
      <div className="bg-[#0a1326] border border-slate-700 rounded-xl shadow-2xl overflow-hidden text-slate-100">
        {/* Строка формул / адрес активной ячейки Excel */}
        <div className="bg-[#0f172a] border-b border-slate-700 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 bg-slate-950 border border-slate-700 rounded font-mono font-black text-cyan-300 min-w-[54px] text-center">
              {activeCellAddress}
            </span>
            {selectedCellCount > 1 && (
              <span className="px-2 py-0.5 bg-cyan-500/20 border border-cyan-500/40 rounded font-bold text-cyan-200 text-[11px]">
                {isUz ? `${selectedCellCount} katak` : `Выбрано: ${selectedCellCount}`}
              </span>
            )}
            <span className="text-slate-400 font-serif italic font-bold px-1">fx</span>
            {(() => {
              const liveMonthPreview = monthDraft ? previewFormattedMonth(monthDraft.value) : null;
              if (liveMonthPreview && monthDraft) {
                return (
                  <span className="text-cyan-300 font-semibold tabular-nums">
                    <span className="font-mono text-slate-400">{monthDraft.value}</span>
                    <span className="mx-1.5 text-slate-500">→</span>
                    <strong className="font-bold text-emerald-400">{liveMonthPreview}</strong>
                    <span className="ml-2 text-slate-400 font-normal">
                      {isUz ? '(Enter / Tab bosing)' : '(нажмите Enter / Tab)'}
                    </span>
                  </span>
                );
              }
              if (activeCellCoord?.c === 0) {
                return (
                  <span className="text-slate-300 font-medium tabular-nums">
                    {isUz ? (
                      <>
                        Oyni raqam bilan kiriting: <strong className="font-mono text-cyan-300">01/27</strong> → <strong className="text-white">Январь 2027</strong>, <strong className="font-mono text-cyan-300">11</strong> → <strong className="text-white">Ноябрь 2026</strong>
                      </>
                    ) : (
                      <>
                        Быстрый ввод месяца цифрами: <strong className="font-mono text-cyan-300">01/27</strong> → <strong className="text-white">Январь 2027</strong>, <strong className="font-mono text-cyan-300">11</strong> → <strong className="text-white">Ноябрь 2026</strong>
                      </>
                    )}
                  </span>
                );
              }
              return (
                <span className="text-slate-300 font-semibold">
                  {isUz ? (
                    <>
                      Excel kabi belgilash: <strong className="text-white">Shift + ↓ ↑ ← →</strong>, <strong className="text-white">Shift + Klik</strong>, <strong className="text-white">Ctrl+C / Ctrl+V</strong>, <strong className="text-white">Delete</strong>
                    </>
                  ) : (
                    <>
                      Выделение как в Excel: <strong className="text-white">Shift + ↓ ↑ ← →</strong>, <strong className="text-white">Shift + Клик</strong>, <strong className="text-white">Ctrl+C / Ctrl+V</strong>, <strong className="text-white">Delete</strong>
                    </>
                  )}
                </span>
              );
            })()}
          </div>

          <div className="flex items-center gap-2">
            {activeRowObj && (
              <div className="hidden xl:flex items-center gap-1.5 text-[11px] font-mono bg-slate-950 border border-slate-700 rounded px-2 py-0.5 tabular-nums">
                <span className="font-bold text-slate-300">
                  {activeRowObj.orderNo || (isUz ? '№ yo‘q' : 'Без №')}:
                </span>
                <button type="button" onClick={() => toggleStageSelection('order')} className="hover:underline text-indigo-300 font-bold cursor-pointer">
                  {isUz ? 'Zak' : 'Зак'}:{activeRowObj.qtyOrder}
                </button>
                <span className="text-slate-700">|</span>
                <button type="button" onClick={() => toggleStageSelection('cut')} className="hover:underline text-sky-300 font-bold cursor-pointer">
                  {isUz ? 'Kroy' : 'Крой'}:{activeRowObj.qtyCut}
                </button>
                <span className="text-slate-700">|</span>
                <button type="button" onClick={() => toggleStageSelection('dist')} className="hover:underline text-amber-300 font-bold cursor-pointer">
                  {isUz ? 'Taqs' : 'Разд'}:{activeRowObj.qtyDistribution}
                </button>
                <span className="text-slate-700">|</span>
                <button type="button" onClick={() => toggleStageSelection('sew')} className="hover:underline text-purple-300 font-bold cursor-pointer">
                  {isUz ? 'Tikuv' : 'Пошив'}:{activeRowObj.qtySewing}
                </button>
                <span className="text-slate-700">|</span>
                <button type="button" onClick={() => toggleStageSelection('pack')} className="hover:underline text-emerald-300 font-bold cursor-pointer">
                  {isUz ? 'Qad' : 'Упак'}:{activeRowObj.qtyPackaging}
                </button>
              </div>
            )}

            {hasUnsavedChanges ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 font-bold text-[11px]">
                <Sparkles className="w-3 h-3 text-amber-300" />
                <span>{isUz ? 'Qoralama • Saqlash bosing' : 'Черновик • Нажмите Сохранить'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 font-bold text-[11px]">
                <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                <span>
                  {lastSavedAt
                    ? isUz
                      ? `Saqlangan ${lastSavedAt}`
                      : `Сохранено ${lastSavedAt}`
                    : isUz
                    ? 'Saqlangan'
                    : 'Сохранено'}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Основная прокручиваемая таблица Excel */}
        <div
          onScroll={() => {
            if (colorDropdown) setColorDropdown(null);
          }}
          className="overflow-x-auto max-h-[68vh] overflow-y-auto bg-[#0a1326]"
        >
          <table className="w-full border-collapse text-xs font-sans select-none">
            <thead className="sticky top-0 z-20 shadow-xs">
              {/* Заголовки столбцов Excel (A, B, C...) */}
              <tr className="bg-[#0f172a] text-slate-400 text-[10px] font-mono font-bold select-none">
                <th className="border border-slate-700 px-1.5 py-0.5 w-9 text-center bg-slate-900">#</th>
                {editableColumns.map((col, idx) => {
                  const colHighlighted =
                    normRange ? idx >= normRange.minC && idx <= normRange.maxC : activeCellCoord?.c === idx;
                  return (
                    <React.Fragment key={`xl-let-${col.key}`}>
                      {isMultiStage && idx === 7 && (
                        <th className="border border-slate-700 px-1 py-0.5 text-center bg-[#0f172a] text-slate-500">
                          •
                        </th>
                      )}
                      {visibleSizes.length === 0 && idx === 7 && (
                        <th className="border border-slate-700 px-1 py-0.5 text-center bg-[#0f172a] text-amber-400/80">
                          ±
                        </th>
                      )}
                      <th
                        className={`border border-slate-700 px-1 py-0.5 text-center ${
                          colHighlighted ? 'bg-cyan-950 text-cyan-300' : ''
                        }`}
                      >
                        {getExcelColLetter(idx)}
                      </th>
                    </React.Fragment>
                  );
                })}
                <th className="border border-slate-700 px-1 py-0.5 text-center">Σ</th>
                <th className="border border-slate-700 px-1 py-0.5 text-center">{isUz ? 'Qol' : 'Ост'}</th>
                <th className="border border-slate-700 px-1 py-0.5 text-center">%</th>
                <th className="border border-slate-700 px-1 py-0.5 text-center">—</th>
              </tr>

              {/* Названия колонок */}
              <tr className="bg-slate-900 text-slate-100 font-black text-[11px] uppercase tracking-tight">
                <th className="border border-slate-700 px-2 py-2 bg-slate-950 text-center text-slate-300">№</th>
                <th className="border border-slate-700 px-2 py-2 min-w-[125px] text-left">{isUz ? 'Oy' : 'Месяц'}</th>
                <th className="border border-slate-700 px-2 py-2 min-w-[115px] text-left">{isUz ? 'Brend' : 'Бренд'}</th>
                <th className="border border-slate-700 px-2 py-2 min-w-[115px] text-left">{isUz ? 'Zakaz №' : 'Заказ №'}</th>
                <th className="border border-slate-700 px-2 py-2 min-w-[130px] text-left">{isUz ? 'Model' : 'Модель'}</th>
                <th className="border border-slate-700 px-2 py-2 min-w-[105px] text-left">{isUz ? 'Rang' : 'Цвет'}</th>
                <th className="border border-slate-700 px-2 py-2 min-w-[88px] text-left">{isUz ? 'Artikul' : 'Артикул'}</th>
                <th className="border border-slate-700 px-2 py-2 min-w-[82px] text-center">{isUz ? 'Rost' : 'Рост'}</th>
                {isMultiStage && (
                  <th className="border border-slate-700 px-2 py-2 min-w-[86px] text-center bg-slate-950 text-cyan-300">
                    {isUz ? 'Bosqich' : 'Этап'}
                  </th>
                )}
                {visibleSizes.length === 0 ? (
                  <th className="border border-slate-700 px-2 py-2 min-w-[118px] text-center bg-slate-950/90 text-amber-300">
                    <button
                      type="button"
                      onClick={() => customSizeInputRef.current?.focus()}
                      className="hover:text-amber-200 cursor-pointer flex flex-col items-center mx-auto"
                    >
                      <span>{isUz ? '+ Razmerlar' : '+ Размеры'}</span>
                      <span className="text-[9px] font-semibold text-slate-400 normal-case">
                        {isUz ? 'Yuqoridan tanlang' : 'Выберите выше'}
                      </span>
                    </button>
                  </th>
                ) : (
                  visibleSizes.map(sz => {
                    const isUnusedZero = STAGE_ORDER.every(
                      st => (totalsSummary.sizeTotalsByStage[st]?.[sz] || 0) === 0
                    );
                    return (
                      <th
                        key={`xl-h-${sz}`}
                        className={`relative border border-slate-700 px-1.5 py-2 min-w-[58px] text-center font-black ${
                          isMultiStage ? 'bg-slate-900 text-white' : activeStageMeta.colHdrCls
                        }`}
                      >
                        {isUnusedZero && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              handleDismissSingleSize(sz);
                            }}
                            className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-slate-800/90 hover:bg-rose-600 text-slate-300 hover:text-white flex items-center justify-center text-[9px] leading-none cursor-pointer"
                            title={isUz ? `${sz} ustunini olib tashlash` : `Убрать пустой столбец ${sz}`}
                          >
                            ×
                          </button>
                        )}
                        <div>{sz}</div>
                        <div className="text-[9px] font-bold opacity-80 normal-case">
                          {isMultiStage
                            ? `${selectedStages.length} ${isUz ? 'bosqich' : 'эт.'}`
                            : isUz
                            ? activeStageMeta.labelUz
                            : activeStageMeta.labelRu}
                        </div>
                      </th>
                    );
                  })
                )}
                <th
                  className={`border border-slate-700 px-2.5 py-2 min-w-[74px] text-center font-black ${
                    isMultiStage ? 'bg-slate-950 text-white' : activeStageMeta.totalCls
                  }`}
                >
                  {isUz ? 'JAMI' : 'ВСЕГО'}
                </th>
                <th className="border border-slate-700 px-2 py-2 min-w-[62px] text-center text-rose-300 bg-rose-950/60">
                  {isUz ? 'Brak' : 'Брак'}
                </th>
                <th className="border border-slate-700 px-2 py-2 min-w-[68px] text-center text-emerald-300 bg-emerald-950/60">
                  {isUz ? "Jo'nat." : 'Отгр.'}
                </th>
                <th className="border border-slate-700 px-2 py-2 min-w-[68px] text-center text-indigo-300 bg-indigo-950/60">
                  {isUz ? 'Qoldiq' : 'Остаток'}
                </th>
                <th className="border border-slate-700 px-2 py-2 min-w-[56px] text-center bg-emerald-950/50 text-emerald-300">
                  {isUz ? 'Yop%' : 'Закр%'}
                </th>
                <th className="border border-slate-700 px-2 py-2 min-w-[125px] text-left">
                  {isUz ? 'Izoh' : 'Примечание'}
                </th>
                <th className="border border-slate-700 px-2 py-2 min-w-[80px] text-center">
                  {isUz ? 'Amallar' : 'Действия'}
                </th>
              </tr>
            </thead>

            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={editableColumns.length + (isMultiStage ? 6 : 5) + (visibleSizes.length === 0 ? 1 : 0)}
                    className="border border-slate-700 px-6 py-12 text-center bg-[#0b1529]"
                  >
                    <div className="max-w-md mx-auto space-y-3">
                      <p className="text-sm font-black text-white">
                        {rows.length === 0
                          ? (isUz ? 'Buyurtmalar jadvali hozircha bo‘sh' : 'Таблица заказов пока пуста')
                          : (isUz ? "Tanlangan filtr bo'yicha qator topilmadi" : 'По выбранному фильтру строки не найдены')}
                      </p>
                      <p className="text-xs text-slate-400">
                        {isUz
                          ? 'Yangi qator qo‘shing yoki Excel’dan Ctrl+V orqali ma’lumotlarni joylang.'
                          : 'Добавьте первую строку заказа прямо в таблицу или вставьте данные через Ctrl+V.'}
                      </p>
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAddInlineRow()}
                          className="px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer shadow"
                        >
                          <Plus className="w-4 h-4" />
                          <span>{isUz ? 'Birinchi qatorni qo‘shish' : 'Добавить первую строку'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={onOpenExcelPasteTab}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ClipboardPaste className="w-4 h-4" />
                          <span>{isUz ? 'Excel’dan joylash' : 'Вставить из Excel'}</span>
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                displayedSubRows.map(sub => {
                  const { row, orderIdx, stage, isFirstSubRow, isLastSubRow, visualR: rIdx } = sub;
                  const matrix = sizeMatrices[row.id];
                  const isRowSelected = row.id === selectedRowId;
                  const stMeta = STAGE_TABS.find(s => s.id === stage) || STAGE_TABS[0];
                  const rowSpanCount = selectedStages.length;
                  const rowStageTotal = visibleSizes.reduce(
                    (sum, sz) => sum + (Number(matrix?.values?.[sz]?.[stage]) || 0),
                    0
                  );
                  const hasPhoto = Boolean(modelImages[row.id] || modelImages[row.model]);

                  const openColorDropdownForEl = (el: HTMLInputElement) => {
                    const rect = el.getBoundingClientRect();
                    const openUpward = window.innerHeight - rect.bottom < 160;
                    setColorDropdown({
                      rowId: row.id,
                      top: openUpward ? Math.max(8, rect.top - 148) : rect.bottom + 2,
                      left: Math.min(rect.left, Math.max(8, window.innerWidth - 180)),
                      width: rect.width
                    });
                  };

                  const renderEditableCell = (
                    cIdx: number,
                    colKey: string,
                    val: string,
                    onChangeVal: (v: string) => void,
                    opts?: {
                      placeholder?: string;
                      listId?: string;
                      align?: 'left' | 'center';
                      extraInputCls?: string;
                      tdBgCls?: string;
                      rowSpan?: number;
                      isColorField?: boolean;
                      isMonthField?: boolean;
                    }
                  ) => {
                    const isActive = activeCellCoord?.r === rIdx && activeCellCoord?.c === cIdx;
                    const inRange = isCellInRange(rIdx, cIdx);
                    const isMultiRange = inRange && selectedCellCount > 1 && normRange !== null;
                    const topEdge = isMultiRange && rIdx === normRange!.minR ? 'border-t-2 border-t-cyan-400' : '';
                    const botEdge = isMultiRange && rIdx === normRange!.maxR ? 'border-b-2 border-b-cyan-400' : '';
                    const leftEdge = isMultiRange && cIdx === normRange!.minC ? 'border-l-2 border-l-cyan-400' : '';
                    const rightEdge = isMultiRange && cIdx === normRange!.maxC ? 'border-r-2 border-r-cyan-400' : '';

                    return (
                      <td
                        key={`${row.id}-${stage}-${colKey}`}
                        rowSpan={opts?.rowSpan && opts.rowSpan > 1 ? opts.rowSpan : undefined}
                        onMouseEnter={() => {
                          if (isDraggingRef.current) {
                            setRangeEndCell({ r: rIdx, c: cIdx });
                            setActiveCellCoord({ r: rIdx, c: cIdx });
                          }
                        }}
                        className={`p-0 border border-slate-700/80 align-middle ${opts?.tdBgCls || ''} ${
                          isMultiRange
                            ? `bg-cyan-500/20 ${topEdge} ${botEdge} ${leftEdge} ${rightEdge}`
                            : isActive
                            ? 'ring-2 ring-inset ring-cyan-400 bg-cyan-500/15'
                            : ''
                        }`}
                      >
                        <input
                          type="text"
                          data-og-r={rIdx}
                          data-og-c={cIdx}
                          data-row-id={row.id}
                          data-col-key={colKey}
                          list={opts?.listId}
                          value={val}
                          placeholder={opts?.placeholder ?? ''}
                          onMouseDown={e => {
                            if (e.shiftKey && (anchorCell || activeCellCoord)) {
                              e.preventDefault();
                              const baseAnchor = anchorCell || activeCellCoord!;
                              suppressFocusResetRef.current = true;
                              isDraggingRef.current = true;
                              setAnchorCell(baseAnchor);
                              setRangeEndCell({ r: rIdx, c: cIdx });
                              setActiveCellCoord({ r: rIdx, c: cIdx });
                              e.currentTarget.focus();
                            } else {
                              isDraggingRef.current = true;
                              setAnchorCell({ r: rIdx, c: cIdx });
                              setRangeEndCell({ r: rIdx, c: cIdx });
                              setActiveCellCoord({ r: rIdx, c: cIdx });
                            }
                            if (opts?.isColorField) {
                              openColorDropdownForEl(e.currentTarget);
                            }
                          }}
                          onFocus={e => {
                            setActiveCellCoord({ r: rIdx, c: cIdx });
                            if (!suppressFocusResetRef.current) {
                              if (!isDraggingRef.current) {
                                setAnchorCell({ r: rIdx, c: cIdx });
                                setRangeEndCell({ r: rIdx, c: cIdx });
                              }
                              e.currentTarget.select();
                            }
                            suppressFocusResetRef.current = false;
                            onSelectRow(row.id);
                            if (opts?.isColorField) {
                              openColorDropdownForEl(e.currentTarget);
                            } else if (colorDropdown) {
                              setColorDropdown(null);
                            }
                          }}
                          onBlur={() => {
                            if (opts?.isColorField) {
                              setColorDropdown(null);
                            }
                            if (opts?.isMonthField) {
                              if (cancelMonthEscapeRef.current) {
                                cancelMonthEscapeRef.current = false;
                                setMonthDraft(null);
                                return;
                              }
                              if (monthDraft?.rowId === row.id) {
                                commitMonthDraft(row.id, monthDraft.value);
                              }
                            }
                          }}
                          onDoubleClick={() => {
                            manualCaretRef.current = true;
                          }}
                          onChange={e => onChangeVal(e.target.value)}
                          onKeyDown={e => handleCellKeyDown(e, rIdx, cIdx)}
                          onPaste={e => handleCellPaste(e, rIdx, cIdx)}
                          className={`w-full px-1.5 py-1.5 bg-transparent focus:outline-none text-xs placeholder:text-slate-600 ${
                            opts?.align === 'center' ? 'text-center' : 'text-left'
                          } ${opts?.extraInputCls || 'text-slate-100 font-semibold'}`}
                        />
                      </td>
                    );
                  };

                  let colCounter = 7;
                  const defectColIdx = 7 + visibleSizes.length;
                  const shippedColIdx = defectColIdx + 1;
                  const notesColIdx = defectColIdx + 2;

                  return (
                    <tr
                      key={`${row.id}-${stage}`}
                      onClick={() => onSelectRow(row.id)}
                      className={`${isRowSelected ? 'bg-amber-500/10' : 'bg-[#0b1529] hover:bg-slate-800/60'} ${
                        isMultiStage && isLastSubRow ? 'border-b-2 border-b-slate-500' : ''
                      }`}
                    >
                      {isFirstSubRow && (
                        <>
                          <td
                            rowSpan={rowSpanCount > 1 ? rowSpanCount : undefined}
                            className={`border border-slate-700/80 px-1.5 py-1.5 text-center font-mono text-[11px] font-bold select-none align-middle ${
                              isRowSelected ? 'bg-amber-500/30 text-amber-200' : 'bg-slate-900 text-slate-400'
                            }`}
                          >
                            {orderIdx + 1}
                          </td>

                          {renderEditableCell(
                            0,
                            'month',
                            monthDraft?.rowId === row.id ? monthDraft.value : (row.month || ''),
                            v => {
                              setMonthDraft({ rowId: row.id, value: v });
                              if (monthsList.includes(v)) {
                                onUpdateRowField(row.id, 'month', v);
                              }
                            },
                            {
                              listId: 'excel-months-datalist',
                              placeholder: '01/27',
                              extraInputCls: 'font-semibold text-cyan-300',
                              rowSpan: rowSpanCount,
                              isMonthField: true
                            }
                          )}
                          {renderEditableCell(
                            1,
                            'brand',
                            row.brand || '',
                            v => onUpdateRowField(row.id, 'brand', v),
                            { listId: 'excel-brands-datalist', placeholder: isUz ? 'Brend' : 'Бренд', extraInputCls: 'font-bold text-indigo-300', rowSpan: rowSpanCount }
                          )}
                          {renderEditableCell(
                            2,
                            'orderNo',
                            row.orderNo || '',
                            v => onUpdateRowField(row.id, 'orderNo', v),
                            { placeholder: isUz ? 'Zakaz №' : '№ заказа', extraInputCls: 'font-mono font-black text-white', rowSpan: rowSpanCount }
                          )}
                          {renderEditableCell(
                            3,
                            'model',
                            row.model || '',
                            v => onUpdateRowField(row.id, 'model', v),
                            { placeholder: isUz ? 'Model' : 'Модель', extraInputCls: 'font-bold text-slate-100', rowSpan: rowSpanCount }
                          )}
                          {renderEditableCell(
                            4,
                            'color',
                            row.color || '',
                            v => onUpdateRowField(row.id, 'color', v),
                            { isColorField: true, placeholder: isUz ? 'Rang' : 'Цвет', extraInputCls: 'font-bold text-slate-100', rowSpan: rowSpanCount }
                          )}
                          {renderEditableCell(
                            5,
                            'colorCode',
                            row.colorCode || '',
                            v => onUpdateRowField(row.id, 'colorCode', v),
                            { placeholder: isUz ? 'Artikul' : 'Артикул', extraInputCls: 'font-mono text-slate-300', rowSpan: rowSpanCount }
                          )}
                          {renderEditableCell(
                            6,
                            'rost',
                            row.rost || '',
                            v => onUpdateRowField(row.id, 'rost', v),
                            { listId: 'excel-rost-datalist', placeholder: isUz ? 'Rost' : 'Рост', align: 'center', extraInputCls: 'font-mono font-bold text-slate-200', rowSpan: rowSpanCount }
                          )}
                        </>
                      )}

                      {isMultiStage && (
                        <td className={`border border-slate-700/80 px-1.5 py-1 text-center font-black text-[10px] whitespace-nowrap ${stMeta.colHdrCls}`}>
                          {isUz ? stMeta.labelUz : stMeta.labelRu}
                        </td>
                      )}

                      {visibleSizes.length === 0 ? (
                        isFirstSubRow && (
                          <td
                            rowSpan={rowSpanCount > 1 ? rowSpanCount : undefined}
                            className="border border-slate-700/80 px-2 py-1 text-center align-middle bg-slate-950/40"
                          >
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                customSizeInputRef.current?.focus();
                              }}
                              className="text-[11px] font-bold text-amber-300/80 hover:text-amber-200 underline decoration-dotted cursor-pointer whitespace-nowrap"
                            >
                              {isUz ? '+ Razmer tanlang' : '+ Выбрать размер'}
                            </button>
                          </td>
                        )
                      ) : (
                        visibleSizes.map(sz => {
                          const val = matrix?.values?.[sz]?.[stage] ?? 0;
                          const cIdx = colCounter++;
                          return renderEditableCell(
                            cIdx,
                            `sz:${sz}`,
                            val > 0 ? String(val) : '',
                            v => onUpdateSizeCell(row.id, sz, stage, v),
                            {
                              placeholder: '0',
                              align: 'center',
                              extraInputCls:
                                stage === 'pack'
                                  ? 'font-mono tabular-nums font-black text-emerald-300 placeholder:text-slate-600'
                                  : 'font-mono tabular-nums font-bold text-white placeholder:text-slate-600',
                              tdBgCls: stMeta.rowTintCls
                            }
                          );
                        })
                      )}

                      {/* ВСЕГО для этапа строки */}
                      <td className={`border border-slate-700/80 px-2 py-1.5 text-center font-mono tabular-nums font-black ${stMeta.totalCls}`}>
                        {rowStageTotal}
                      </td>

                      {isFirstSubRow && (
                        <>
                          {/* Брак */}
                          {renderEditableCell(
                            defectColIdx,
                            'defect',
                            (matrix?.defect ?? row.qtyDefect) > 0 ? String(matrix?.defect ?? row.qtyDefect) : '',
                            v => onUpdateDefect(row.id, v),
                            {
                              placeholder: '0',
                              align: 'center',
                              tdBgCls: 'bg-rose-950/30',
                              extraInputCls: 'font-mono tabular-nums font-bold text-rose-300 placeholder:text-rose-800',
                              rowSpan: rowSpanCount
                            }
                          )}

                          {/* Отгрузка */}
                          {renderEditableCell(
                            shippedColIdx,
                            'qtyShipped',
                            row.qtyShipped > 0 ? String(row.qtyShipped) : '',
                            v => onUpdateRowField(row.id, 'qtyShipped', v),
                            {
                              placeholder: '0',
                              align: 'center',
                              tdBgCls: 'bg-emerald-950/30',
                              extraInputCls: 'font-mono tabular-nums font-bold text-emerald-300 placeholder:text-emerald-800',
                              rowSpan: rowSpanCount
                            }
                          )}

                          {/* Остаток на складе */}
                          <td
                            rowSpan={rowSpanCount > 1 ? rowSpanCount : undefined}
                            className="border border-slate-700/80 px-2 py-1.5 text-center font-mono tabular-nums font-black bg-indigo-950/40 text-indigo-200 align-middle"
                          >
                            {row.qtyStock}
                          </td>

                          {/* Закр % */}
                          <td
                            rowSpan={rowSpanCount > 1 ? rowSpanCount : undefined}
                            className="border border-slate-700/80 px-1.5 py-1.5 text-center font-mono tabular-nums font-black text-[11px] bg-emerald-950/40 text-emerald-300 align-middle"
                          >
                            {row.percent}%
                          </td>

                          {/* Примечание */}
                          {renderEditableCell(
                            notesColIdx,
                            'notes',
                            row.notes || '',
                            v => onUpdateRowField(row.id, 'notes', v),
                            { placeholder: isUz ? 'Izoh...' : 'Примечание...', extraInputCls: 'text-slate-200', rowSpan: rowSpanCount }
                          )}

                          {/* Действия */}
                          <td
                            rowSpan={rowSpanCount > 1 ? rowSpanCount : undefined}
                            className="border border-slate-700/80 px-1.5 py-1 text-center align-middle"
                            onClick={e => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleAddInlineRow(row)}
                                className="p-1 rounded bg-indigo-500/20 hover:bg-indigo-600 text-indigo-300 hover:text-white cursor-pointer"
                                title={isUz ? "Yangi rang/rost uchun zakazni nusxalash" : 'Дублировать заказ для нового цвета/роста'}
                              >
                                <CopyPlus className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectRow(row.id);
                                  onOpenPhotoForRow(row.id);
                                }}
                                className={`p-1 rounded cursor-pointer ${
                                  hasPhoto
                                    ? 'bg-amber-500/30 text-amber-200 border border-amber-400/50'
                                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                                }`}
                                title={isUz ? 'Model rasmi / eskizi' : 'Фото / эскиз модели'}
                              >
                                <ImageIcon className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (rows.some(r => r.id === row.id)) {
                                    onRequestDeleteRow(row);
                                  } else {
                                    setBlankStarterId(`ord-new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
                                  }
                                }}
                                className="p-1 rounded bg-rose-500/20 hover:bg-rose-600 text-rose-300 hover:text-white cursor-pointer"
                                title={isUz ? "Qatorni o'chirish" : 'Удалить строку'}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>

            {filteredRows.length > 0 && (
              <tfoot className="sticky bottom-0 z-10">
                {selectedStages.map((st, sIdx) => {
                  const stMeta = STAGE_TABS.find(s => s.id === st) || STAGE_TABS[0];
                  const stageSizes = totalsSummary.sizeTotalsByStage[st];
                  const stageGrand = totalsSummary.stageGrandTotals[st];
                  return (
                    <tr key={`tot-${st}`} className="bg-slate-900 text-amber-200 font-black text-xs border-t-2 border-amber-400/70">
                      {sIdx === 0 && (
                        <td
                          colSpan={8}
                          rowSpan={isMultiStage ? selectedStages.length : undefined}
                          className="border border-slate-700 px-3 py-2 text-right uppercase align-middle bg-amber-500/15 text-amber-300"
                        >
                          {isUz ? 'JAMI' : 'ИТОГО'} ({filteredRows.length} {isUz ? 'qator' : 'стр.'}
                          {!isMultiStage && ` • ${isUz ? stMeta.labelUz : stMeta.labelRu}`}):
                        </td>
                      )}
                      {isMultiStage && (
                        <td className={`border border-slate-700 px-1.5 py-1.5 text-center font-black text-[10px] ${stMeta.colHdrCls}`}>
                          {isUz ? stMeta.labelUz : stMeta.labelRu}
                        </td>
                      )}
                      {visibleSizes.length === 0 ? (
                        <td className="border border-slate-700 px-1.5 py-1.5 text-center font-mono text-slate-500 bg-slate-950/90">
                          —
                        </td>
                      ) : (
                        visibleSizes.map(sz => (
                          <td key={`xl-tot-${st}-${sz}`} className="border border-slate-700 px-1.5 py-1.5 text-center font-mono tabular-nums bg-slate-950/90 text-white">
                            {stageSizes[sz] > 0 ? stageSizes[sz].toLocaleString() : '0'}
                          </td>
                        ))
                      )}
                      <td className="border border-slate-700 px-2.5 py-1.5 text-center font-mono tabular-nums text-sm bg-amber-500/20 text-amber-200">
                        {stageGrand.toLocaleString()}
                      </td>
                      {sIdx === 0 && (
                        <>
                          <td
                            rowSpan={isMultiStage ? selectedStages.length : undefined}
                            className="border border-slate-700 px-2 py-2 text-center font-mono tabular-nums text-rose-300 bg-rose-950/40 align-middle"
                          >
                            {totalsSummary.totalDefect.toLocaleString()}
                          </td>
                          <td
                            rowSpan={isMultiStage ? selectedStages.length : undefined}
                            className="border border-slate-700 px-2 py-2 text-center font-mono tabular-nums text-emerald-300 bg-emerald-950/40 align-middle"
                          >
                            {totalsSummary.totalShipped.toLocaleString()}
                          </td>
                          <td
                            rowSpan={isMultiStage ? selectedStages.length : undefined}
                            className="border border-slate-700 px-2 py-2 text-center font-mono tabular-nums text-indigo-200 bg-indigo-950/40 align-middle"
                          >
                            {totalsSummary.totalStock.toLocaleString()}
                          </td>
                          <td
                            colSpan={3}
                            rowSpan={isMultiStage ? selectedStages.length : undefined}
                            className="border border-slate-700 px-2 py-2 text-left text-[11px] font-bold align-middle bg-slate-950"
                          >
                            <button
                              type="button"
                              onClick={() => handleAddInlineRow()}
                              className="px-2.5 py-1 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{isUz ? 'Yangi qator' : 'Добавить строку'}</span>
                            </button>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
