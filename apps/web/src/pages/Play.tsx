/**
 * Jouer (its own tab): a game against a bot playing what Lichess players of its level play,
 * through my repertoires. The opponent chosen, big (the list of bots to change it), and the
 * repertoire to test (all of them, or one) before Défier.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Me } from '../api';
import { t } from '../i18n';
import { PageHeader } from '../ui';
import { PlayCard } from './Home';

const CHOICE_KEY = 'e4e5.playRepertoire';

export function Play({ me }: { me: Me }) {
  const reps = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  const active = (reps.data ?? []).filter((r) => r.active);
  // The repertoire tested (kept on this device); none or gone: all of them.
  const [choice, setChoice] = useState<string | null>(() => localStorage.getItem(CHOICE_KEY));
  const chosen = active.find((r) => r.id === choice);
  const pick = (id: string | null) => {
    if (id) localStorage.setItem(CHOICE_KEY, id);
    else localStorage.removeItem(CHOICE_KEY);
    setChoice(id);
  };
  const to = chosen ? `/r/${chosen.id}/train?mode=test` : '/train?mode=test';
  return (
    <div className="narrow-page play-page">
      <PageHeader title={t('Jouer', 'Play')} subtitle={t('Une partie contre un adversaire qui joue comme les joueurs de son niveau', 'A game against an opponent playing like players of its level')} />
      {/* The repertoire tested: one list, by colour (as many repertoires as one has, on one line). */}
      {active.length > 1 && (
        <label className="play-rep-select">
          <span>{t('Répertoire testé', 'Repertoire tested')}</span>
          <select value={chosen?.id ?? ''} onChange={(e) => pick(e.target.value || null)}>
            <option value="">{t('Tous les répertoires', 'All repertoires')}</option>
            {(['white', 'black'] as const).map((c) => {
              const list = active.filter((r) => r.color === c);
              return list.length ? (
                <optgroup key={c} label={c === 'white' ? t('Avec les Blancs', 'With White') : t('Avec les Noirs', 'With Black')}>
                  {list.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </optgroup>
              ) : null;
            })}
          </select>
        </label>
      )}
      {/* The opponent (the list of bots to change it), then Défier. */}
      <PlayCard me={me} to={to} />
    </div>
  );
}
