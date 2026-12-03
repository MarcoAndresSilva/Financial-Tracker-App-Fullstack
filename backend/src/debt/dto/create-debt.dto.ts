import { AmountUnit, DebtKind } from '@prisma/client';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
} from 'class-validator';

const isInstallments = (o: CreateDebtDto) => o.kind === DebtKind.INSTALLMENTS;
const isFreeAmount = (o: CreateDebtDto) => o.kind === DebtKind.FREE_AMOUNT;

/**
 * Los campos obligatorios dependen del tipo: una deuda en cuotas se describe
 * como la informa el banco ("dividendo 42 de 300, UF 8,44, vence el 1 de
 * diciembre"); una de monto libre, solo con su total.
 */
export class CreateDebtDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEnum(DebtKind)
  kind: DebtKind;

  @IsUUID()
  @IsNotEmpty()
  walletId: string;

  // --- En cuotas ---
  @ValidateIf(isInstallments)
  @IsInt()
  @Min(1)
  totalInstallments?: number;

  @ValidateIf(isInstallments)
  @IsNumber()
  @IsPositive()
  installmentValue?: number;

  @ValidateIf(isInstallments)
  @IsEnum(AmountUnit)
  unit?: AmountUnit;

  @IsOptional()
  @IsInt()
  @Min(0)
  initialPaidInstallments?: number;

  /** Vencimiento de la próxima cuota a pagar, ej. "2026-12-01". */
  @ValidateIf(isInstallments)
  @IsDateString()
  nextDueDate?: string;

  // --- Monto libre ---
  @ValidateIf(isFreeAmount)
  @IsNumber()
  @IsPositive()
  totalAmount?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  initialPaidAmount?: number;

  // --- Último pago ya hecho (Paso 90) ---
  /**
   * "Ya pagué la cuota de este mes": el pago YA está dentro de lo pagado antes
   * (cuotas o monto). Se anota como gasto para que aparezca en Transacciones,
   * pero la deuda no lo vuelve a contar.
   */
  @IsOptional()
  @IsNumber()
  @IsPositive()
  initialPaymentAmount?: number;

  /** Día del pago, ej. "2026-12-03". Obligatorio si viene el monto. */
  @ValidateIf((o: CreateDebtDto) => o.initialPaymentAmount !== undefined)
  @IsDateString()
  initialPaymentDate?: string;

  /** Monto libre: "pago mensual habitual" (ej. 300000). Lo usa el presupuesto. */
  @IsOptional()
  @IsNumber()
  @IsPositive()
  plannedMonthlyPayment?: number;
}
