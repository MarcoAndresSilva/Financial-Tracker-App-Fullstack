import { Component, ViewChild, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MATERIAL_MODULES } from '../../../shared/material/material.module';
import { AiQuickAddComponent } from '../ai-quick-add/ai-quick-add.component';
import { TransactionDraft } from '../../services/ai.service';

export interface AiDraftDialogData {
  walletId: string;
}

export interface AiDraftDialogResult {
  draft: TransactionDraft;
}

/** Ejemplos que se pueden tocar: muestran qué se puede escribir. */
export const AI_EXAMPLES = [
  'gasté 15 lucas en el súper ayer',
  'bencina 40 lucas',
  'me pagaron el sueldo, 1.200.000',
];

/**
 * El diálogo "Añadir con IA" (Paso 93): explica qué escribir, ofrece ejemplos
 * y contiene la caja. Cuando llega el borrador se cierra devolviéndolo; quien
 * lo abrió (AiTransactionFlowService) abre el formulario de transacción.
 */
@Component({
  selector: 'app-ai-draft-dialog',
  standalone: true,
  imports: [MatDialogModule, AiQuickAddComponent, ...MATERIAL_MODULES],
  templateUrl: './ai-draft-dialog.component.html',
  styleUrls: ['./ai-draft-dialog.component.scss'],
})
export class AiDraftDialogComponent {
  readonly data = inject<AiDraftDialogData>(MAT_DIALOG_DATA);
  private dialogRef =
    inject<MatDialogRef<AiDraftDialogComponent, AiDraftDialogResult>>(MatDialogRef);

  @ViewChild(AiQuickAddComponent) private quickAdd!: AiQuickAddComponent;

  readonly examples = AI_EXAMPLES;

  useExample(example: string): void {
    this.quickAdd.setText(example);
  }

  onDraft(draft: TransactionDraft): void {
    this.dialogRef.close({ draft });
  }
}
