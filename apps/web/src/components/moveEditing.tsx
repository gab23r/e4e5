/**
 * Editing the moves of a repertoire (pages/Reading.tsx): main / paused moves set
 * by dragging them in the row of a position's moves (`dropMove`), the comment and annotation of a
 * move (`CommentNote`). Each change is saved, then the repertoire and what depends on it reloaded.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api, type RepertoireDetail, type StoredMove } from '../api';
import { t } from '../i18n';
import { Button } from '../ui';
import { MOVE_NAGS, moveNag } from './Nag';
import type { DropTarget } from './useMoveDrag';

export type MovePatch = { m: StoredMove; patch: { isMain?: boolean; paused?: boolean } };

/** A main / paused change applied to the moves, by the rules of updateMove (same chapter, same position). */
export function applyPatch(moves: StoredMove[], { m, patch }: MovePatch): StoredMove[] {
  const same = (x: StoredMove) => x.chapterId === m.chapterId && x.fromFen === m.fromFen;
  if (patch.isMain) return moves.map((x) => (x.id === m.id ? { ...x, isMain: true, paused: false } : same(x) ? { ...x, isMain: false } : x));
  if (patch.paused) {
    const wasMain = moves.find((x) => x.id === m.id)?.isMain;
    const heir = wasMain ? moves.find((x) => same(x) && x.id !== m.id && !x.paused) : undefined;
    return moves.map((x) => (x.id === m.id ? { ...x, isMain: false, paused: true } : x === heir ? { ...x, isMain: true } : x));
  }
  return moves.map((x) => (x.id === m.id ? { ...x, ...patch } : x));
}


/** The move annotations offered, from the best to the worst. */
const NAG_CHOICES = [3, 1, 5, 6, 2, 4];


/** The changes to the moves of the repertoire `id` (main, paused, comment, annotation). */
export function useMoveEdits(id: string) {
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['repertoire', id] }),
      qc.invalidateQueries({ queryKey: ['gaps'] }),
      qc.invalidateQueries({ queryKey: ['training-summary'] }),
      qc.invalidateQueries({ queryKey: ['repertoires'] }),
    ]);
  /**
   * Main and paused moves, set by dragging the moves of a position (see dropMove). Shown at once
   * (same rules as updateMove: the main move is never paused, pausing it hands the main line to
   * the first other move still trained), then reloaded.
   */
  const arrange = useMutation({
    mutationFn: async (patches: MovePatch[]) => {
      for (const p of patches) await api.updateMove(p.m.chapterId, p.m.id, p.patch);
    },
    onMutate: (patches) => {
      qc.setQueryData<RepertoireDetail>(['repertoire', id], (d) => d && { ...d, moves: patches.reduce(applyPatch, d.moves) });
    },
    onSettled: refresh,
  });
  /**
   * A move dropped in the row of its position (`here`: its moves, the trained ones first): at the
   * top of the moves trained, it becomes the main move; in the paused zone, it is paused (it and
   * what only follows it are not trained).
   */
  const dropMove = (here: StoredMove[], moveId: number, target: DropTarget) => {
    const m = here.find((x) => x.id === moveId);
    if (!m) return;
    const active = here.filter((x) => !x.paused);
    if (target.zone === 'paused') {
      if (!m.paused) arrange.mutate([{ m, patch: { paused: true } }]);
    } else if (target.index === 0) {
      if (m.paused || !m.isMain) arrange.mutate([{ m, patch: { isMain: true } }]);
    } else if (m.paused) {
      arrange.mutate([{ m, patch: { paused: false } }]);
    } else if (active[0]?.id === m.id && active[1]) {
      // The main move dropped lower: the move now on top becomes the main one.
      arrange.mutate([{ m: active[1], patch: { isMain: true } }]);
    }
  };
  const setComment = useMutation({
    mutationFn: ({ m, comment }: { m: StoredMove; comment: string }) => api.updateMove(m.chapterId, m.id, { comment: comment || null }),
    onSuccess: refresh,
  });
  /** The move's annotation (!, ?, !!…; null: none); its other NAGs (positions, ±…) are kept. */
  const setNag = useMutation({
    mutationFn: ({ m, nag }: { m: StoredMove; nag: number | null }) => {
      const nags = [...(m.nags ?? []).filter((n) => !(n in MOVE_NAGS)), ...(nag ? [nag] : [])];
      return api.updateMove(m.chapterId, m.id, { nags: nags.length ? nags : null });
    },
    onSuccess: refresh,
  });
  return { arrange, dropMove, setComment, setNag, refresh };
}

/**
 * Comment of the move leading to the position: shown as text with a pencil to edit it (the
 * pencil to add one sits elsewhere: the end of the line, the strip); the text area and the
 * annotations only appear while editing.
 */
export function CommentNote({
  move,
  editing,
  live = false,
  onEdit,
  onSave,
  onNag,
  aside,
}: {
  move: StoredMove;
  editing: boolean;
  /** Always open, each change kept at once (no Enregistrer / Annuler): a move not saved yet. */
  live?: boolean;
  onEdit: (on: boolean) => void;
  onSave: (comment: string) => void;
  onNag: (nag: number | null) => void;
  /** At the right end of the Enregistrer / Annuler row (e.g. actions on the move itself). */
  aside?: ReactNode;
}) {
  const [text, setText] = useState(move.comment ?? '');
  const current = moveNag(move.nags);
  if (!editing && !live) {
    if (!move.comment) return null;
    return (
      <div className="comment-note">
        <span className="comment">{move.comment}</span>
        <Button size="sm" variant="ghost" icon="pencil" title={t('Modifier le commentaire', 'Edit the comment')} onClick={() => onEdit(true)} />
      </div>
    );
  }
  const save = () => {
    if (text.trim() !== (move.comment ?? '')) onSave(text.trim());
    onEdit(false);
  };
  return (
    <div className="comment-box">
      {/* The move's annotation: saved at once; the one chosen again removes it. */}
      <div className="nag-picker" role="group" aria-label={t(`Annotation de ${move.san}`, `Annotation of ${move.san}`)}>
        {NAG_CHOICES.map((n) => {
          const nag = MOVE_NAGS[n]!;
          const on = current?.symbol === nag.symbol;
          return (
            <button key={n} type="button" className={`nag-choice nag-${nag.kind} ${on ? 'on' : ''}`} aria-pressed={on} title={on ? t(`Retirer « ${nag.label} »`, `Remove “${nag.label}”`) : nag.label} onClick={() => onNag(on ? null : n)}>
              {nag.symbol}
            </button>
          );
        })}
      </div>
      <textarea
        autoFocus={!live}
        placeholder={t(`Commentaire sur ${move.san}…`, `Comment on ${move.san}…`)}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (live) onSave(e.target.value.trim());
        }}
        rows={live ? 2 : 3}
      />
      {!live && (
      <div className="row">
        <Button size="sm" variant="primary" onClick={save}>{t('Enregistrer', 'Save')}</Button>
        <Button size="sm" variant="ghost" onClick={() => (setText(move.comment ?? ''), onEdit(false))}>{t('Annuler', 'Cancel')}</Button>
        {aside && <span className="comment-box-aside">{aside}</span>}
      </div>
      )}
    </div>
  );
}
