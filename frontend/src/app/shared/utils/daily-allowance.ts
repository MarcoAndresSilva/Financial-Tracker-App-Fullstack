import { Period } from '../../core/services/period-context.service';

/** Si el período del Home ya pasó, es el actual o todavía no llega. */
export type PeriodTense = 'past' | 'current' | 'future';

export function periodTense(period: Period, today: Date): PeriodTense {
  const current = today.getFullYear() * 12 + today.getMonth();
  const shown = period.year * 12 + (period.month - 1);
  if (shown < current) return 'past';
  return shown === current ? 'current' : 'future';
}

/**
 * "Puedes gastar ~$X al día hasta fin de mes" (Paso 94): lo que queda del mes
 * repartido entre los días que faltan, contando hoy. Solo tiene sentido en el
 * mes en curso y si queda algo. Se redondea hacia ABAJO: un "puedes gastar"
 * nunca debe pasarse, ni por un peso.
 */
export function dailyAllowance(left: number, period: Period, today: Date): number | null {
  if (periodTense(period, today) !== 'current' || left <= 0) return null;
  const daysInMonth = new Date(period.year, period.month, 0).getDate();
  const daysLeft = daysInMonth - today.getDate() + 1;
  return Math.floor(left / daysLeft);
}
