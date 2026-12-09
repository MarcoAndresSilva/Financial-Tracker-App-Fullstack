import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';

/** Largo máximo de la frase: suficiente para "gasté 15 lucas en el súper ayer". */
export const MAX_DRAFT_TEXT_LENGTH = 300;

export class TransactionDraftDto {
  @IsUUID()
  walletId: string;

  /** La frase del usuario. Se valida sin los espacios de los bordes. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_DRAFT_TEXT_LENGTH)
  text: string;
}
