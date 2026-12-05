export interface BoldPdfTableThemeOptions {
  compact?: boolean;
  halign?: 'left' | 'center' | 'right';
  headBg?: [number, number, number];
  bodyFontSize?: number;
  headFontSize?: number;
  cellPadding?: number;
}

export function getBoldPdfTableStyles(fontName: string, options: BoldPdfTableThemeOptions = {}) {
  const compact = Boolean(options.compact);
  const bodySize = options.bodyFontSize ?? (compact ? 8.5 : 9.5);
  const headSize = options.headFontSize ?? (compact ? 8.8 : 9.8);
  const padding = options.cellPadding ?? (compact ? 1.8 : 2.3);

  return {
    styles: {
      font: fontName,
      fontStyle: 'bold' as const,
      fontSize: bodySize,
      textColor: [15, 23, 42] as [number, number, number],
      lineColor: [30, 41, 59] as [number, number, number],
      lineWidth: 0.4,
      cellPadding: padding,
      valign: 'middle' as const,
      ...(options.halign ? { halign: options.halign } : {})
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold' as const,
      fontSize: headSize,
      fillColor: (options.headBg ?? [15, 23, 42]) as [number, number, number],
      textColor: [255, 255, 255] as [number, number, number],
      lineColor: [30, 41, 59] as [number, number, number],
      lineWidth: 0.45,
      halign: (options.halign ?? 'center') as 'left' | 'center' | 'right',
      valign: 'middle' as const
    },
    alternateRowStyles: {
      fillColor: [241, 245, 249] as [number, number, number]
    },
    footStyles: {
      font: fontName,
      fontStyle: 'bold' as const,
      fontSize: compact ? 9 : 10,
      fillColor: [254, 240, 138] as [number, number, number],
      textColor: [15, 23, 42] as [number, number, number],
      lineColor: [15, 23, 42] as [number, number, number],
      lineWidth: 0.45
    }
  };
}
