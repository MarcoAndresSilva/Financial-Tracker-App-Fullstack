import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { finalize } from 'rxjs';
import { MATERIAL_MODULES } from '../../../shared/material/material.module';
import { NotificationService } from '../../../core/services/notification.service';
import { AiService, TransactionDraft } from '../../services/ai.service';

/** El mismo largo máximo que acepta el backend. */
export const MAX_AI_TEXT_LENGTH = 300;

/**
 * "Añadir con IA" (Paso 93): la caja donde se escribe la frase ("gasté 15
 * lucas en el súper ayer"). Pide el borrador al backend y lo emite; no guarda
 * nada ni sabe de formularios. Vive dentro de AiDraftDialogComponent.
 */
@Component({
  selector: 'app-ai-quick-add',
  standalone: true,
  imports: [ReactiveFormsModule, MatProgressSpinnerModule, ...MATERIAL_MODULES],
  templateUrl: './ai-quick-add.component.html',
  styleUrls: ['./ai-quick-add.component.scss'],
})
export class AiQuickAddComponent {
  private aiService = inject(AiService);
  private notification = inject(NotificationService);

  @Input({ required: true }) walletId: string | null = null;
  @Output() draft = new EventEmitter<TransactionDraft>();

  readonly maxLength = MAX_AI_TEXT_LENGTH;
  readonly text = new FormControl('', { nonNullable: true });
  /**
   * El FormGroup no es decorativo: con `[formGroup]` en el <form>, Angular
   * intercepta el Enter (ngSubmit). Sin él, el navegador hace el submit
   * nativo y recarga la página.
   */
  readonly form = new FormGroup({ text: this.text });
  /** Mientras el modelo responde: un segundo Enter no envía otra petición. */
  isThinking = false;

  get canSubmit(): boolean {
    return !this.isThinking && !!this.walletId && this.text.value.trim().length > 0;
  }

  submit(): void {
    if (!this.canSubmit) return;
    this.isThinking = true;
    this.aiService
      .transactionDraft(this.walletId!, this.text.value.trim())
      .pipe(finalize(() => (this.isThinking = false)))
      .subscribe({
        next: (draft) => this.draft.emit(draft),
        error: (err: unknown) =>
          this.notification.error(
            (err as { error?: { message?: string } })?.error?.message ??
              'El asistente no está disponible en este momento. Puedes anotarla a mano.',
          ),
      });
  }

  /** Pone una frase (ej. al tocar un ejemplo). */
  setText(value: string): void {
    this.text.setValue(value);
  }
}
