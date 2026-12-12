/**
 * "Revoir vos erreurs" (from the training's screen): my mistakes of the last days on positions
 * that were due, one at a time on a board that stays. The right move played: put right, the next
 * one comes. Indice: the piece to move, then the move (an arrow). Suivant: the next one (this one
 * after the others).
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { playUci } from '@mansuba/core';
import { api, type ReviewError } from '../api';
import { Board } from '../components/Board';
import { San } from '../components/Nag';
import { t } from '../i18n';
import { Icon, PageHeader, plural } from '../ui';
import { errorId, putAsideError, useTrainingErrors, whenText } from './Home';

export function Mistakes() {
  const reps = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  const byId = useMemo(() => new Map((reps.data ?? []).map((r) => [r.id, r])), [reps.data]);
  const { errors, loaded } = useTrainingErrors(byId);
  /** Put right here (hidden at once), and passed (Suivant: after the others). */
  const [done, setDone] = useState<string[]>([]);
  const [passed, setPassed] = useState<string[]>([]);
  const left = errors.filter((e) => !done.includes(errorId(e)));
  const order = [...left.filter((e) => !passed.includes(errorId(e))), ...passed.map((k) => left.find((e) => errorId(e) === k)).filter((e): e is ReviewError => !!e)];
  const error = order[0];
  return (
    <div className="mistakes-page">
      <PageHeader
        back="/train"
        backInHistory
        title={t('Revoir vos erreurs', 'Review your mistakes')}
        subtitle={error ? t(`${plural(left.length, 'erreur', 'erreurs')} à revoir`, `${plural(left.length, 'mistake', 'mistakes')} to review`) : undefined}
      />
      {!loaded ? (
        <p className="muted">{t('Chargement…', 'Loading…')}</p>
      ) : !error ? (
        <p className="muted mistakes-empty">{t('Aucune erreur à revoir : bravo !', 'No mistake to review: well done!')}</p>
      ) : (
        <MistakeDrill
          key={errorId(error)}
          error={error}
          name={byId.get(error.repertoireId)?.name}
          onSolved={() => {
            putAsideError(error);
            setDone((d) => [...d, errorId(error)]);
          }}
          onNext={() => setPassed((p) => [...p.filter((k) => k !== errorId(error)), errorId(error)])}
          hasNext={order.length > 1}
        />
      )}
    </div>
  );
}

/** One mistake: the position, the moves I played there (orange arrows), the right move to find. */
function MistakeDrill({ error, name, onSolved, onNext, hasNext }: { error: ReviewError; name?: string; onSolved: () => void; onNext: () => void; hasNext: boolean }) {
  /** 0: nothing shown; 1: the piece to move; 2: the move (arrow). Two wrong moves: the arrow. */
  const [hint, setHint] = useState(0);
  const [misses, setMisses] = useState(0);
  const [solved, setSolved] = useState(false);
  const move = error.uci ? playUci(error.fen, error.uci) : null;
  const wrong = [...new Set(error.played)].filter((u) => u !== error.uci).flatMap((u) => {
    const m = playUci(error.fen, u);
    return m ? [{ uci: u, san: m.san }] : [];
  });
  const arrow = (uci: string, brush: string): DrawShape => ({ orig: uci.slice(0, 2) as Key, dest: uci.slice(2, 4) as Key, brush });
  const shown = Math.max(hint, misses >= 2 ? 2 : 0);
  const shapes: DrawShape[] = solved || !error.uci
    ? []
    : [
        ...(shown === 0 ? wrong.map((w) => arrow(w.uci, 'played')) : []),
        ...(shown === 1 ? [{ orig: error.uci.slice(0, 2) as Key, brush: 'repertoire' }] : []),
        ...(shown === 2 ? [arrow(error.uci, 'repertoire')] : []),
      ];
  const play = (uci: string) => {
    if (!error.uci || uci !== error.uci) {
      setMisses((n) => n + 1);
      return false;
    }
    setSolved(true);
    setTimeout(onSolved, 900);
    return true;
  };
  const mode = error.mode === 'test' ? t('contre le bot', 'against the bot') : t('en révision', 'in review');
  return (
    <>
      <div className="extend-board">
        {name && <div className="board-rep">{name}</div>}
        <Board
          fen={solved && move ? move.toFen : error.fen}
          orientation={error.color}
          lastMove={solved ? (error.uci ?? undefined) : undefined}
          shapes={shapes}
          onMove={solved || !error.uci ? undefined : play}
        />
      </div>
      <p className="mistake-text">
        {solved && move ? (
          t(<>✓ <strong className="good-move"><San san={move.san} /></strong>, bien joué !</>, <>✓ <strong className="good-move"><San san={move.san} /></strong>, well played!</>)
        ) : (
          <>
            {wrong.length > 0 && (
              <>
                {t('Vous avez joué ', 'You played ')}
                {wrong.map((w, i) => (
                  <span key={w.uci}>
                    {i > 0 && ', '}
                    <strong className="hole-move"><San san={w.san} /></strong>
                  </span>
                ))}{' '}
              </>
            )}
            {t(`(${mode}, ${whenText(error.reviewedAt)}).`, `(${mode}, ${whenText(error.reviewedAt)}).`)}{' '}
            {shown === 2 && move
              ? t(<>Le bon coup : <strong className="good-move"><San san={move.san} /></strong>, jouez-le.</>, <>The right move: <strong className="good-move"><San san={move.san} /></strong>, play it.</>)
              : t('Retrouvez le bon coup.', 'Find the right move.')}
          </>
        )}
      </p>
      {/* Always in the same place: Indice (the piece, then the move), Suivant. */}
      <div className="extend-actions mistake-actions">
        <button type="button" onClick={() => setHint((h) => Math.min(2, Math.max(h, shown) + 1))} disabled={solved || shown >= 2}>
          <Icon name="bulb" size={22} />
          {shown === 0 ? t('Indice', 'Hint') : t('Solution', 'Solution')}
        </button>
        <button type="button" className="go" onClick={onNext} disabled={!hasNext || solved}>
          <Icon name="chevron" size={22} />
          {t('Suivant', 'Next')}
        </button>
      </div>
    </>
  );
}
