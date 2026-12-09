import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Observable, map, of, switchMap } from 'rxjs';
import {
  AiDraftDialogComponent,
  AiDraftDialogData,
  AiDraftDialogResult,
} from '../components/ai-draft-dialog/ai-draft-dialog.component';
import {
  TransactionFormComponent,
  TransactionFormData,
} from '../../transactions/components/transaction-form/transaction-form.component';

/**
 * El flujo "Añadir con IA" (Paso 93), igual desde el Home y desde
 * Transacciones:
 *   1. diálogo con la caja → borrador;
 *   2. formulario de transacción de siempre, ya completado;
 *   3. el usuario revisa y guarda (o cancela).
 *
 * Cada vez que se abre, la caja parte vacía: no se guarda la frase de un
 * intento anterior.
 */
@Injectable({ providedIn: 'root' })
export class AiTransactionFlowService {
  private dialog = inject(MatDialog);

  /** Emite true si se guardó una transacción (para recargar la pantalla). */
  start(walletId: string): Observable<boolean> {
    return this.dialog
      .open<AiDraftDialogComponent, AiDraftDialogData, AiDraftDialogResult>(
        AiDraftDialogComponent,
        { width: '520px', maxWidth: '95vw', data: { walletId } },
      )
      .afterClosed()
      .pipe(
        switchMap((result) => (result ? this.openForm(walletId, result) : of(false))),
      );
  }

  private openForm(walletId: string, { draft }: AiDraftDialogResult): Observable<boolean> {
    const data: TransactionFormData = {
      walletId,
      preset: { ...draft, fromAi: true },
    };
    return this.dialog
      .open(TransactionFormComponent, { width: '500px', data })
      .afterClosed()
      .pipe(map((saved) => !!saved));
  }
}
