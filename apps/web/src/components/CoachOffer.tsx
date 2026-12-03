/**
 * The coach offers to read chapters just imported from Lichess (a new repertoire, chapters added
 * by an update): its face, a question, "Apprendre", and a cross to decline when given `onDismiss`.
 */
import { t } from '../i18n';
import { Button } from '../ui';
import { BotAvatar, COACH_FACE } from './BotAvatar';

export function CoachOffer({ text, to, onDismiss }: { text: string; to: string; onDismiss?: () => void }) {
  return (
    <div className="coach-offer" role="status">
      <BotAvatar name={COACH_FACE} size={36} />
      <p>{text}</p>
      <Button variant="primary" size="sm" icon="book" to={to}>
        {t('Apprendre', 'Learn')}
      </Button>
      {onDismiss && <Button variant="ghost" size="sm" icon="close" title={t('Non merci', 'No thanks')} onClick={onDismiss} />}
    </div>
  );
}
