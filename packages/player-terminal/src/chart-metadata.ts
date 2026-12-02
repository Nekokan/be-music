import type { BeMusicJSON } from '@be-music/chart-source';

export function sanitizeMetadataText(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function resolveChartSubartist(chart: BeMusicJSON): string | undefined {
  const subartists = chart.bmson.info.subartists;
  if (Array.isArray(subartists)) {
    const credits = subartists.map(sanitizeMetadataText).filter((value) => value !== undefined);
    if (credits.length > 0) return credits.join(', ');
  }
  return sanitizeMetadataText(chart.metadata.extras.SUBARTIST);
}
