/**
 * The chapters of the repertoire open, above the board, as in a Lichess study: one
 * is open at a time (its moves are on the board), picked in a select. "Organiser les chapitres" (menu
 * of the page) opens the dialog organising them (order, pause, rename, move, delete, new chapter).
 */
import type { Color } from '@mansuba/core';
import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ChapterInfo, type StoredMove } from '../api';
import { t } from '../i18n';
import { Button } from '../ui';
import { ChaptersDialog } from './ChaptersDialog';

export function ChapterBar({
  repertoireId,
  color,
  chapters,
  moves,
  current,
  boardFen,
  onSelect,
  organizing,
  onOrganize,
  extra,
  label,
  className = '',
}: {
  repertoireId: string;
  color: Color;
  chapters: ChapterInfo[];
  moves: StoredMove[];
  current: ChapterInfo | undefined;
  /** Position on the board (not the chapter's start): offered as the start of a new chapter. */
  boardFen: string | null;
  onSelect: (id: string) => void;
  /** The dialog organising the chapters is open (asked from the page menu). */
  organizing: boolean;
  onOrganize: (open: boolean) => void;
  /** At the end of the bar (e.g. the reading's progress). */
  extra?: ReactNode;
  /** A chapter's words in the list after its name (e.g. how much is read). */
  label?: (c: ChapterInfo) => string;
  className?: string;
}) {
  const qc = useQueryClient();
  const count = new Map<string, number>();
  for (const m of moves) count.set(m.chapterId, (count.get(m.chapterId) ?? 0) + 1);
  /**
   * The repertoire reloaded first (awaited), then what depends on it recomputed in the background:
   * the device's database answers one request at a time, and the missing moves (statistics of every
   * position) take long; started first, they kept the chapters waiting.
   */
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['repertoire', repertoireId] });
    for (const key of ['repertoires', 'training-summary', 'gaps', 'games-report']) void qc.invalidateQueries({ queryKey: [key] });
  };
  // Failed: the repertoire as saved (a change shown at once is undone).
  const change = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: refresh,
    onError: () => qc.invalidateQueries({ queryKey: ['repertoire', repertoireId] }),
  });
  const create = useMutation({
    mutationFn: ({ name, startFen }: { name: string; startFen?: string }) =>
      api.createChapters(repertoireId, [{ name, ...(startFen ? { pgn: `[FEN "${startFen}"]\n[SetUp "1"]\n\n*` } : {}) }]),
    onSuccess: async ([created]) => {
      await refresh();
      if (created) onSelect(created.chapter.id);
    },
  });
  const optionLabel = (c: ChapterInfo, i: number) =>
    `${i + 1}. ${c.name}${label ? ` ${label(c)}` : ''}${c.active ? '' : t(' · en pause', ' · paused')}`;

  return (
    <div className={`chapter-bar ${className}`}>
      {chapters.length ? (
        <select
          className={current?.active === false ? 'paused' : ''}
          aria-label={t('Chapitre', 'Chapter')}
          value={current?.id ?? ''}
          onChange={(e) => onSelect(e.target.value)}
        >
          {chapters.map((c, i) => (
            <option key={c.id} value={c.id}>{optionLabel(c, i)}</option>
          ))}
        </select>
      ) : (
        <span className="muted small-text">{t('Ce répertoire n’a pas encore de chapitre.', 'This repertoire has no chapter yet.')}</span>
      )}
      {!chapters.length && (
        <Button size="sm" variant="primary" icon="plus" onClick={() => onOrganize(true)}>{t('Nouveau chapitre', 'New chapter')}</Button>
      )}
      {extra}
      {change.error && <p className="error small-text">{change.error.message}</p>}
      {organizing && (
        <ChaptersDialog
          repertoireId={repertoireId}
          color={color}
          chapters={chapters}
          movesOf={(id) => count.get(id) ?? 0}
          currentId={current?.id}
          boardFen={boardFen}
          run={(run) => change.mutateAsync(run)}
          create={(name, startFen) => create.mutateAsync({ name, startFen })}
          onSelect={onSelect}
          onClose={() => onOrganize(false)}
        />
      )}
    </div>
  );
}
