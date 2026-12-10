import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MATERIAL_MODULES } from '../../../shared/material/material.module';
import { MonthlySummary } from '../../../services/dashboard.service';
import { Period } from '../../../core/services/period-context.service';
import { dailyAllowance, periodTense } from '../../../shared/utils/daily-allowance';

const STATUS_COLORS = {
  good: '#0ca30c',
  warning: '#fab219',
  serious: '#ec835a',
  critical: '#d03b3b',
  neutral: '#898781',
} as const;

export interface SpendingMood {
  icon: string;
  color: string;
  label: string;
  message: string;
}

function buildSpendingMood(percentage: number | null): SpendingMood {
  if (percentage === null) {
    return {
      icon: 'sentiment_neutral',
      color: STATUS_COLORS.neutral,
      label: 'Sin datos',
      message: 'Registra tus ingresos del mes para activar esta alerta.',
    };
  }
  if (percentage < 50) {
    return {
      icon: 'sentiment_very_satisfied',
      color: STATUS_COLORS.good,
      label: 'Vas tranquilo',
      message: 'Vas tranquilo, todavía te queda bastante margen este mes.',
    };
  }
  if (percentage < 80) {
    return {
      icon: 'sentiment_satisfied',
      color: STATUS_COLORS.warning,
      label: 'Atención',
      message: 'Vas bien, pero empieza a prestar atención al resto del mes.',
    };
  }
  if (percentage <= 100) {
    return {
      icon: 'sentiment_dissatisfied',
      color: STATUS_COLORS.serious,
      label: 'Cuidado',
      message: 'Cuidado, estás cerca de gastar todo lo que entró este mes.',
    };
  }
  return {
    icon: 'sentiment_very_dissatisfied',
    color: STATUS_COLORS.critical,
    label: 'Te pasaste',
    message: 'Te pasaste de lo que ganaste este mes.',
  };
}

/**
 * Tarjeta del mes en el Home (Paso 94). Responde "¿cuánto me queda?" con un
 * número protagonista ("Te quedan"), la carita como sello de estado, la barra
 * de lo gastado, las calugas de Ingresos y Gastos (links a Transacciones) y
 * el mensaje. Solo presentación: recibe el resumen del mes y el período.
 */
@Component({
  selector: 'app-home-month-card',
  standalone: true,
  imports: [CommonModule, RouterModule, ...MATERIAL_MODULES],
  templateUrl: './home-month-card.component.html',
  styleUrls: ['./home-month-card.component.scss'],
})
export class HomeMonthCardComponent {
  @Input({ required: true }) summary!: MonthlySummary;
  @Input({ required: true }) period!: Period;

  get mood(): SpendingMood {
    return buildSpendingMood(this.summary.percentageSpent);
  }

  /** Ingresos − gastos del mes (negativo si se gastó de más). */
  get left(): number {
    return this.summary.totalIncome - this.summary.totalExpense;
  }

  /** "Te quedan" / "Te quedó" (mes pasado) / "Te pasaste por". */
  get leftLabel(): string {
    if (this.left < 0) return 'Te pasaste por';
    return periodTense(this.period, new Date()) === 'past' ? 'Te quedó' : 'Te quedan';
  }

  /** "Puedes gastar ~$X al día": solo en el mes en curso y si queda algo. */
  get dailyAllowance(): number | null {
    return dailyAllowance(this.left, this.period, new Date());
  }

  /** Arco y barra: el % real puede pasar de 100, pero se llenan al tope. */
  get spentPct(): number {
    return Math.max(0, Math.min(this.summary.percentageSpent ?? 0, 100));
  }
}
