import { describe, expect, test } from 'vite-plus/test';
import { parseBMS } from '@be-music/chart-parser';
import { resolveChartSubartist, sanitizeMetadataText } from './chart-metadata.ts';

describe('sanitizeMetadataText', () => {
  test('trims the text', () => {
    expect(sanitizeMetadataText('  Title  ')).toBe('Title');
    expect(sanitizeMetadataText('Title')).toBe('Title');
  });

  test('treats missing and blank text as absent', () => {
    expect(sanitizeMetadataText(undefined)).toBeUndefined();
    expect(sanitizeMetadataText('')).toBeUndefined();
    expect(sanitizeMetadataText(' \t\n ')).toBeUndefined();
  });
});

describe('resolveChartSubartist', () => {
  test('reads BMS credits and falls back to them when bmson has no nonblank credits', () => {
    const chart = parseBMS('#TITLE Sample\n#SUBARTIST BMS credits');
    expect(resolveChartSubartist(chart)).toBe('BMS credits');
    chart.bmson.info.subartists = [' '];
    expect(resolveChartSubartist(chart)).toBe('BMS credits');
  });

  test('joins nonblank bmson credits in order and leaves missing credits empty', () => {
    const chart = parseBMS('#TITLE Sample');
    expect(resolveChartSubartist(chart)).toBeUndefined();
    chart.bmson.info.subartists = [' movie: Example ', '', 'art: Example'];
    expect(resolveChartSubartist(chart)).toBe('movie: Example, art: Example');
  });
});
