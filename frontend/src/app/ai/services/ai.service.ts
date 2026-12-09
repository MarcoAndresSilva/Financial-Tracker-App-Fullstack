import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

/**
 * Borrador de transacción propuesto por la IA (Paso 92). El backend ya lo
 * limpió: la subcategoría es de esta wallet (o null) y la fecha nunca es futura.
 */
export interface TransactionDraft {
  type: 'EXPENSE' | 'INCOME';
  amount: number | null;
  /** 'YYYY-MM-DD' */
  date: string;
  categoryId: string | null;
  subcategoryId: string | null;
  description: string;
}

/**
 * Funciones con IA. Habla solo con NUESTRO backend: la API key de Anthropic
 * vive en el servidor y nunca llega al navegador.
 */
@Injectable({ providedIn: 'root' })
export class AiService {
  private http = inject(HttpClient);
  private apiUrl = environment.apiUrl;

  /** Frase → borrador. No guarda nada. */
  transactionDraft(walletId: string, text: string): Observable<TransactionDraft> {
    return this.http.post<TransactionDraft>(`${this.apiUrl}/ai/transaction-draft`, {
      walletId,
      text,
    });
  }
}
