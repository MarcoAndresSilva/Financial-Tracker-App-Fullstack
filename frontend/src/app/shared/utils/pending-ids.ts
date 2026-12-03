import { Observable, finalize } from 'rxjs';

/**
 * Qué elementos de una lista tienen una petición en curso (Paso 91).
 *
 * Con un backend lento, un botón "Eliminar" que no se bloquea deja confirmar
 * dos veces: la segunda petición falla (el elemento ya no existe) y muestra un
 * error. Es el mismo problema del doble clic del Paso 73, pero por fila: se
 * bloquea solo el botón de ESE elemento, no la lista entera.
 *
 * Uso: `deleting.has(id)` en `[disabled]` y en la guarda del método, y
 * `deleting.track(id, peticion$)` al llamar al service.
 */
export class PendingIds {
  private readonly ids = new Set<string>();

  has(id: string): boolean {
    return this.ids.has(id);
  }

  /** Marca el id mientras dura la petición; lo libera al terminar, falle o no. */
  track<T>(id: string, request$: Observable<T>): Observable<T> {
    this.ids.add(id);
    return request$.pipe(finalize(() => this.ids.delete(id)));
  }
}
