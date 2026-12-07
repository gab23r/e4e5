import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { fmt, t } from './i18n';

type Stats = typeof import('./local/stats');
type IndexFile = Awaited<ReturnType<Stats['statsIndex']>>['files'][number];

const lib = () => import('./local/stats');

export const bucketLabel = (b: number, next?: number) =>
  b === 0 ? t('Moins de 1000', 'Under 1000') : next ? `${b}–${next - 1}` : t(`${b} et plus`, `${b} and up`);
export const mo = (bytes: number) => `${fmt(bytes / 1e6, { maximumFractionDigits: bytes < 1e7 ? 1 : 0, minimumFractionDigits: bytes < 1e7 ? 1 : 0 })} ${t('Mo', 'MB')}`;
const pct = (n: number) => t(`${n} %`, `${n}%`);

/**
 * The statistics files: the ones published (index), the ones on this device, and downloading them
 * (progress per rating bucket). `missing`: the buckets of `ratings` not on the device yet.
 */
export function useLocalStats(ratings: number[]) {
  const [index, setIndex] = useState<Awaited<ReturnType<Stats['statsIndex']>> | null>(null);
  const [files, setFiles] = useState<Awaited<ReturnType<Stats['localStatsFiles']>>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<number, string>>({});
  const queryClient = useQueryClient();
  const refresh = async () => setFiles(await (await lib()).localStatsFiles());
  useEffect(() => {
    void lib().then(async (m) => {
      await m.statsIndex().then(setIndex, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      await refresh().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    });
  }, []);
  const here = new Set(files.map((f) => f.bucket));
  const download = async (file: IndexFile) => {
    setBusy((b) => ({ ...b, [file.bucket]: pct(0) }));
    try {
      await (await lib()).downloadStats(file, (p) =>
        setBusy((b) => ({ ...b, [file.bucket]: p.total ? pct(Math.round((100 * p.loaded) / p.total)) : mo(p.loaded) })),
      );
      setError(null);
    } catch (e) {
      setError(`${bucketLabel(file.bucket)}${t(' : ', ': ')}${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(({ [file.bucket]: _, ...rest }) => rest);
      await refresh();
      await queryClient.invalidateQueries();
    }
  };
  const remove = async (bucket: number) => {
    await (await lib()).deleteStats(bucket);
    await refresh();
    await queryClient.invalidateQueries();
  };
  const offered = index?.files ?? [];
  const missing = offered.filter((f) => ratings.includes(f.bucket) && !here.has(f.bucket));
  const downloadMissing = async () => {
    for (const f of missing) await download(f);
  };
  return { index, offered, here, missing, busy, error, download, remove, downloadMissing };
}
