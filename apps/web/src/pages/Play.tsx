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
      {active.length > 1 && (
        <section className="play-reps">
          <h3>{t('Quel répertoire tester ?', 'Which repertoire to test?')}</h3>
          <div className="play-rep-choices" role="radiogroup" aria-label={t('Répertoire testé', 'Repertoire tested')}>
            <button type="button" role="radio" aria-checked={!chosen} className={`play-rep ${!chosen ? 'on' : ''}`} onClick={() => pick(null)}>
              {t('Tous', 'All')}
            </button>
            {active.map((r) => (
              <button key={r.id} type="button" role="radio" aria-checked={chosen?.id === r.id} className={`play-rep ${chosen?.id === r.id ? 'on' : ''}`} onClick={() => pick(r.id)}>
                <span className={`play-rep-color ${r.color}`} aria-hidden="true" />
                {r.name}
              </button>
            ))}
          </div>
        </section>
      )}
      {/* The opponent (the list of bots to change it), then Défier. */}
      <PlayCard me={me} to={to} />
    </div>
  );
}
