import { describe, expect, it } from 'vitest';
import {
  formatMonthLabel,
  parseMonthSortValue,
  previewFormattedMonth,
} from './monthFormatter';

describe('monthFormatter', () => {
  it('converts MM/YY and M/YY numeric inputs to Russian month + 4-digit year', () => {
    expect(formatMonthLabel('01/27', 2026)).toBe('Январь 2027');
    expect(formatMonthLabel('1/27', 2026)).toBe('Январь 2027');
    expect(formatMonthLabel('09.26', 2026)).toBe('Сентябрь 2026');
    expect(formatMonthLabel('12-26', 2026)).toBe('Декабрь 2026');
    expect(formatMonthLabel('3 2027', 2026)).toBe('Март 2027');
    expect(formatMonthLabel('11/2026', 2026)).toBe('Ноябрь 2026');
  });

  it('supports YYYY-MM, full dates, standalone month numbers, and Excel serial dates', () => {
    expect(formatMonthLabel('2027-01', 2026)).toBe('Январь 2027');
    expect(formatMonthLabel('2026/10', 2026)).toBe('Октябрь 2026');
    expect(formatMonthLabel('15.01.2027', 2026)).toBe('Январь 2027');
    expect(formatMonthLabel('1', 2026)).toBe('Январь 2026');
    expect(formatMonthLabel('11', 2026)).toBe('Ноябрь 2026');
    // 46388 in Excel serial dates = 2027-01-01
    expect(formatMonthLabel('46388', 2026)).toBe('Январь 2027');
  });

  it('normalizes Russian, Uzbek, and English month text inputs and abbreviations', () => {
    expect(formatMonthLabel('январь 2027', 2026)).toBe('Январь 2027');
    expect(formatMonthLabel('янв 27', 2026)).toBe('Январь 2027');
    expect(formatMonthLabel('yanvar 27', 2026)).toBe('Январь 2027');
    expect(formatMonthLabel('oktabr 26', 2026)).toBe('Октябрь 2026');
    expect(formatMonthLabel('сентябрь', 2026)).toBe('Сентябрь 2026');
  });

  it('leaves invalid month numbers or arbitrary non-month strings untouched', () => {
    expect(formatMonthLabel('13/27', 2026)).toBe('13/27');
    expect(formatMonthLabel('00/27', 2026)).toBe('00/27');
    expect(formatMonthLabel('2027', 2026)).toBe('2027');
    expect(formatMonthLabel('', 2026)).toBe('');
  });

  it('provides live formula preview only when input changes to a formatted month', () => {
    expect(previewFormattedMonth('01/27', 2026)).toBe('Январь 2027');
    expect(previewFormattedMonth('Январь 2027', 2026)).toBeNull();
    expect(previewFormattedMonth('13/27', 2026)).toBeNull();
  });

  it('sorts formatted and numeric months chronologically', () => {
    expect(parseMonthSortValue('Сентябрь 2026')).toBeLessThan(parseMonthSortValue('Декабрь 2026'));
    expect(parseMonthSortValue('Декабрь 2026')).toBeLessThan(parseMonthSortValue('01/27'));
    expect(parseMonthSortValue('01/27')).toBe(parseMonthSortValue('Январь 2027'));
    expect(parseMonthSortValue('Январь 2027')).toBeLessThan(parseMonthSortValue('15.01.2027'));
  });
});
