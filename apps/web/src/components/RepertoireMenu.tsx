/**
 * The ⋯ menu of a repertoire, the same in the editor and in the reading (Éditer | Lire): train,
 * missing moves ignored, chapters, Lichess study, pause, rename, delete. Its actions and dialogs
 * live here; each screen adds its own entries before them (`extra`).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type RepertoireDetail } from '../api';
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
}: {
  repertoire: RepertoireDetail | undefined;
  /** The chapter open (trained alone when the repertoire has several). */
  chapterId: string | undefined;
  /** Missing moves ignored in this repertoire (gap finder): "Rétablir" when there are some. */
  ignoredCount?: number;
  /** After "Rétablir" (the screen forgets the ones it hid itself). */
  onRestored?: () => void;
  /** "Organiser les chapitres" here (the editor); else the editor opens with it (?organize=1). */
  onOrganize?: () => void;
  /** The screen's own entries, first. */
  extra?: MenuItem[];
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
  const several = repertoire.chapters.length > 1;
  const items: MenuItem[] = [
    ...extra,
    {
      label: several ? t('S’entraîner sur ce chapitre', 'Train this chapter') : t('S’entraîner', 'Train'),
      to: `/r/${id}/train${several && chapterId ? `?chapter=${chapterId}` : ''}`,
    },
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
          { label: t('Voir l’étude sur Lichess', 'See the study on Lichess'), onClick: () => window.open(`https://lichess.org/study/${repertoire.lichessStudyId}`, '_blank', 'noopener') },
        ]
      : [
          { label: t('Lier à une étude Lichess…', 'Link to a Lichess study…'), onClick: () => setSyncOpen(true) },
          { label: t('Créer l’étude sur Lichess', 'Create the study on Lichess'), onClick: () => setPushOpen(true) },
        ]),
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
