/**
 * The ⋯ menu of a repertoire (pages/Reading.tsx): missing
 * moves ignored, chapters, Lichess study (link, update, push), reading forgotten, pause, rename, delete. Its actions and dialogs
 * live here; each screen adds its own entries before them (`extra`).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type RepertoireDetail } from '../api';
import { markUnread, readingOf } from '../readingProgress';
import { t } from '../i18n';
import { plural, type MenuItem } from '../ui';
import { PushDialog } from './PushDialog';
import { StudySyncDialog } from './StudySyncDialog';

export function useRepertoireMenu({
  repertoire,
  chapterId,
  ignoredCount = 0,
  onRestored,
  onOrganize,
  extra = [],
  onUnread,
}: {
  repertoire: RepertoireDetail | undefined;
  /** The chapter open (organised from it). */
  chapterId: string | undefined;
  /** Missing moves ignored in this repertoire (gap finder): "Rétablir" when there are some. */
  ignoredCount?: number;
  /** After "Rétablir" (the screen forgets the ones it hid itself). */
  onRestored?: () => void;
  /** "Organiser les chapitres" on this screen; else the repertoire opens with it (?organize=1). */
  onOrganize?: () => void;
  /** The screen's own entries, first. */
  extra?: MenuItem[];
  /** After "Tout marquer comme non lu" (the screen shows its reading progress again). */
  onUnread?: () => void;
}): { items: MenuItem[]; dialogs: ReactNode } {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [syncOpen, setSyncOpen] = useState(false);
  const [pushOpen, setPushOpen] = useState(false);
  const id = repertoire?.id ?? '';
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['repertoire', id] }), qc.invalidateQueries({ queryKey: ['repertoires'] })]);
  const restoreGaps = useMutation({
    mutationFn: api.restoreGaps,
    onSuccess: async () => {
      onRestored?.();
      await qc.invalidateQueries({ queryKey: ['gaps'] });
    },
  });
  const rename = useMutation({ mutationFn: (name: string) => api.renameRepertoire(id, name), onSuccess: refresh });
  const toggleActive = useMutation({
    mutationFn: () => api.setRepertoireActive(id, !repertoire!.active),
    onSuccess: () => Promise.all([refresh(), qc.invalidateQueries({ queryKey: ['training-summary'] })]),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteRepertoire(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['repertoires'] });
      navigate('/repertoires');
    },
  });

  if (!repertoire) return { items: extra, dialogs: null };
  const items: MenuItem[] = [
    ...extra,
    ...(ignoredCount > 0
      ? [
          {
            label: t(`Rétablir ${plural(ignoredCount, 'coup manquant ignoré', 'coups manquants ignorés')}`, `Restore ${plural(ignoredCount, 'ignored missing move', 'ignored missing moves')}`),
            onClick: () => restoreGaps.mutate(),
          },
        ]
      : []),
    onOrganize
      ? { label: t('Organiser les chapitres', 'Organise the chapters'), onClick: onOrganize }
      : { label: t('Organiser les chapitres', 'Organise the chapters'), to: `/r/${id}?${new URLSearchParams({ ...(chapterId ? { chapter: chapterId } : {}), organize: '1' })}` },
    ...(repertoire.lichessStudyId
      ? [
          { label: t('Mettre à jour depuis Lichess', 'Update from Lichess'), onClick: () => setSyncOpen(true) },
          { label: t('Pousser sur Lichess', 'Push to Lichess'), onClick: () => setPushOpen(true) },
        ]
      : [
          { label: t('Lier à une étude Lichess…', 'Link to a Lichess study…'), onClick: () => setSyncOpen(true) },
          { label: t('Créer l’étude sur Lichess', 'Create the study on Lichess'), onClick: () => setPushOpen(true) },
        ]),
    // The whole repertoire as never read (Apprendre starts it again; its reviews are kept).
    ...(readingOf(id).read.length > 0
      ? [
          {
            label: t('Tout marquer comme non lu', 'Mark everything as unread'),
            onClick: () => {
              if (!confirm(t(`Marquer tout « ${repertoire.name} » comme non lu ? Vos révisions sont conservées.`, `Mark all of “${repertoire.name}” as unread? Your reviews are kept.`))) return;
              markUnread(id, repertoire.moves, repertoire.moves.map((m) => m.id));
              void qc.invalidateQueries({ queryKey: ['repertoires'] });
              onUnread?.();
            },
          },
        ]
      : []),
    { label: repertoire.active ? t('Mettre le répertoire en pause', 'Pause the repertoire') : t('Reprendre l’entraînement', 'Resume training'), onClick: () => toggleActive.mutate() },
    {
      label: t('Renommer le répertoire', 'Rename the repertoire'),
      onClick: () => {
        const next = prompt(t('Nouveau nom', 'New name'), repertoire.name)?.trim();
        if (next && next !== repertoire.name) rename.mutate(next);
      },
    },
    {
      label: t('Supprimer le répertoire', 'Delete the repertoire'),
      danger: true,
      onClick: () =>
        confirm(t(`Supprimer le répertoire « ${repertoire.name} », ses chapitres et tous leurs coups ?`, `Delete the repertoire “${repertoire.name}”, its chapters and all their moves?`)) &&
        remove.mutate(),
    },
  ];
  const dialogs = (
    <>
      {syncOpen && <StudySyncDialog repertoire={repertoire} onClose={() => setSyncOpen(false)} />}
      {pushOpen && <PushDialog repertoire={repertoire} onClose={() => setPushOpen(false)} />}
    </>
  );
  return { items, dialogs };
}
