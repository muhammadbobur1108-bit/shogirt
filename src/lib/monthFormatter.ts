export const RU_MONTH_NAMES = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
] as const;

const MONTH_STEMS: Array<[string, number]> = [
  // Russian
  ['январ', 1],
  ['янв', 1],
  ['феврал', 2],
  ['фев', 2],
  ['март', 3],
  ['мар', 3],
  ['апрел', 4],
  ['апр', 4],
  ['май', 5],
  ['мая', 5],
  ['июн', 6],
  ['июл', 7],
  ['август', 8],
  ['авг', 8],
  ['сентябр', 9],
  ['сен', 9],
  ['октябр', 10],
  ['окт', 10],
  ['ноябр', 11],
  ['ноя', 11],
  ['декабр', 12],
  ['дек', 12],
  // Uzbek (Latin & Cyrillic)
  ['yanvar', 1],
  ['yan', 1],
  ['fevral', 2],
  ['fev', 2],
  ['mart', 3],
  ['aprel', 4],
  ['apr', 4],
  ['may', 5],
  ['iyun', 6],
  ['июн', 6],
  ['iyul', 7],
  ['июл', 7],
  ['avgust', 8],
  ['avg', 8],
  ['sentyabr', 9],
  ['sentabr', 9],
  ['sen', 9],
  ['oktyabr', 10],
  ['oktabr', 10],
  ['okt', 10],
  ['noyabr', 11],
  ['noy', 11],
  ['dekabr', 12],
  ['dek', 12],
  // English
  ['january', 1],
  ['jan', 1],
  ['february', 2],
  ['feb', 2],
  ['march', 3],
  ['april', 4],
  ['june', 6],
  ['jun', 6],
  ['july', 7],
  ['jul', 7],
  ['august', 8],
  ['aug', 8],
  ['september', 9],
  ['sept', 9],
  ['sep', 9],
  ['october', 10],
  ['oct', 10],
  ['november', 11],
  ['nov', 11],
  ['december', 12],
  ['dec', 12],
];

function getDefaultFallbackYear(): number {
  const y = new Date().getFullYear();
  return y >= 2000 && y <= 2099 ? y : 2026;
}

function normalizeYearNumber(rawYear: string): number | null {
  const clean = rawYear.trim();
  if (/^\d{4}$/.test(clean)) {
    const y = Number(clean);
    return y >= 1990 && y <= 2099 ? y : null;
  }
  if (/^\d{2}$/.test(clean)) {
    return 2000 + Number(clean);
  }
  return null;
}

function buildMonthLabel(monthIndex1Based: number, year: number): string {
  const name = RU_MONTH_NAMES[monthIndex1Based - 1];
  return name ? `${name} ${year}` : '';
}

/**
 * Converts numeric or abbreviated month strings (e.g. "01/27", "1.2027", "2027-01",
 * "11", "янв 27", "yanvar 27") into the canonical ERP format: "Январь 2027".
 * Returns trimmed input unchanged if it cannot be parsed as a valid month 1..12.
 */
export function formatMonthLabel(raw: string, fallbackYear = getDefaultFallbackYear()): string {
  const trimmed = String(raw ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';

  // 1) MM/YY, M/YY, MM.YY, MM-YY, MM YY, MM/YYYY, M.YYYY (e.g. "01/27" -> "Январь 2027")
  const mmYyMatch = trimmed.match(/^(\d{1,2})\s*[./\-\s]\s*(\d{2}|\d{4})(?:\s*(?:г\.?|y\.?))?$/i);
  if (mmYyMatch) {
    const monthNum = Number(mmYyMatch[1]);
    const yearNum = normalizeYearNumber(mmYyMatch[2]);
    if (monthNum >= 1 && monthNum <= 12 && yearNum !== null) {
      return buildMonthLabel(monthNum, yearNum);
    }
  }

  // 2) YYYY-MM, YYYY/MM, YYYY.MM, YYYY MM (e.g. "2027-01" -> "Январь 2027")
  const yyyyMmMatch = trimmed.match(/^((?:19|20)\d{2})\s*[./\-\s]\s*(\d{1,2})$/);
  if (yyyyMmMatch) {
    const yearNum = Number(yyyyMmMatch[1]);
    const monthNum = Number(yyyyMmMatch[2]);
    if (monthNum >= 1 && monthNum <= 12) {
      return buildMonthLabel(monthNum, yearNum);
    }
  }

  // 3) YYYY-MM-DD (ISO date)
  const isoDateMatch = trimmed.match(/^((?:19|20)\d{2})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (isoDateMatch) {
    const yearNum = Number(isoDateMatch[1]);
    const monthNum = Number(isoDateMatch[2]);
    const dayNum = Number(isoDateMatch[3]);
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      return buildMonthLabel(monthNum, yearNum);
    }
  }

  // 4) DD.MM.YYYY or DD/MM/YY (e.g. "15.01.2027" or "01/01/27")
  const ddMmYyyyMatch = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/);
  if (ddMmYyyyMatch) {
    const dayNum = Number(ddMmYyyyMatch[1]);
    const monthNum = Number(ddMmYyyyMatch[2]);
    const yearNum = normalizeYearNumber(ddMmYyyyMatch[3]);
    if (dayNum >= 1 && dayNum <= 31 && monthNum >= 1 && monthNum <= 12 && yearNum !== null) {
      return buildMonthLabel(monthNum, yearNum);
    }
  }

  // 5) Standalone month number 1..12 or 01..12 (e.g. "1" -> "Январь 2026")
  if (/^0?[1-9]$|^1[0-2]$/.test(trimmed)) {
    const monthNum = Number(trimmed);
    return buildMonthLabel(monthNum, fallbackYear);
  }

  // 6) Excel serial date integer (years ~2000..2099: 36526..73050)
  if (/^\d{5}$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (serial >= 36526 && serial <= 73050) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      const dt = new Date(utcMs);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth() + 1;
      if (m >= 1 && m <= 12 && y >= 2000 && y <= 2099) {
        return buildMonthLabel(m, y);
      }
    }
  }

  // 7) Text month name or abbreviation (RU / UZ / EN) + optional 2-digit or 4-digit year
  const lower = trimmed.toLowerCase().replace(/['`’ʻ]/g, '');
  const sortedStems = [...MONTH_STEMS].sort((a, b) => b[0].length - a[0].length);
  let matchedMonthNum = 0;
  for (const [stem, idx] of sortedStems) {
    // Match stem at word boundary (works with Cyrillic and Latin)
    const idxPos = lower.indexOf(stem);
    if (idxPos !== -1) {
      const prevChar = idxPos > 0 ? lower[idxPos - 1] : '';
      if (!prevChar || /[\s./\-_0-9]/.test(prevChar)) {
        matchedMonthNum = idx;
        break;
      }
    }
  }

  if (matchedMonthNum >= 1 && matchedMonthNum <= 12) {
    const year4Match = trimmed.match(/\b((?:19|20)\d{2})\b/);
    let yearNum = year4Match ? Number(year4Match[1]) : null;
    if (yearNum === null) {
      const trailing2Match = trimmed.match(/(?:^|[\s./\-])(\d{2})(?:\s*(?:г\.?|y\.?))?$/i);
      if (trailing2Match) {
        yearNum = normalizeYearNumber(trailing2Match[1]);
      }
    }
    return buildMonthLabel(matchedMonthNum, yearNum ?? fallbackYear);
  }

  return trimmed;
}

/**
 * Returns a preview formatted label if `raw` converts into a different canonical month label,
 * otherwise `null`. Used for live formula-bar feedback while typing.
 */
export function previewFormattedMonth(raw: string, fallbackYear?: number): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const formatted = formatMonthLabel(trimmed, fallbackYear);
  if (!formatted || formatted === trimmed) return null;
  return formatted;
}

/**
 * Produces a chronological numeric sort key (YYYYMMDD) for both formatted ("Январь 2027" -> 20270100)
 * and unformatted ("01/27" -> 20270100, "15.01.2027" -> 20270115) month values.
 */
export function parseMonthSortValue(raw?: string): number {
  if (!raw) return 0;
  const trimmed = raw.split(',')[0].trim();
  if (!trimmed) return 0;

  // Preserve exact day ordering if full DD.MM.YYYY date is provided
  const ddmmyyyy = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (ddmmyyyy) {
    const dd = Number(ddmmyyyy[1]);
    const mm = Number(ddmmyyyy[2]);
    const yy = normalizeYearNumber(ddmmyyyy[3]) ?? 2026;
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return yy * 10000 + mm * 100 + dd;
    }
  }

  const formatted = formatMonthLabel(trimmed);
  const formattedLower = formatted.toLowerCase();
  let monthNum = 0;
  for (let i = 0; i < RU_MONTH_NAMES.length; i++) {
    if (formattedLower.startsWith(RU_MONTH_NAMES[i].toLowerCase())) {
      monthNum = i + 1;
      break;
    }
  }
  const yearMatch = formatted.match(/\b((?:19|20)\d{2})\b/);
  if (monthNum > 0) {
    const year = yearMatch ? Number(yearMatch[1]) : getDefaultFallbackYear();
    return year * 10000 + monthNum * 100;
  }

  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? 0 : parsed;
}
