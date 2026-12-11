/**
 * "Revoir vos erreurs" (from the training's screen): my training mistakes of the last days, one
 * at a time, full size: the right move played on the board, or "C'est compris".
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from '../api';
import { t } from '../i18n';
import { PageHeader } from '../ui';
import { ErrorDeck } from './Home';

export function Mistakes() {
  const reps = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires });
  const byId = useMemo(() => new Map((reps.data ?? []).map((r) => [r.id, r])), [reps.data]);
  return (
    <div className="narrow-page">
      <PageHeader back="/train" backInHistory title={t('Revoir vos erreurs', 'Review your mistakes')} subtitle={t('Les coups ratés ces 7 derniers jours', 'The moves missed in the last 7 days')} />
      {reps.data && <ErrorDeck reps={byId} />}
    </div>
  );
}
