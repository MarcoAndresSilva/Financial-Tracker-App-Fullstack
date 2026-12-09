import { z } from 'zod';

/**
 * "AÑADIR CON IA" (Paso 92) — el contrato.
 *
 * Una frase como "gasté 15 lucas en el súper ayer" se convierte en un
 * BORRADOR de transacción que el usuario revisa antes de guardar. Este archivo
 * no habla con Claude: define qué forma tiene la respuesta del modelo
 * (`RawDraftSchema`), qué le decimos (`buildSystemPrompt`) y cómo se limpia lo
 * que devuelve (`sanitizeDraft`). Todo es puro y se testea sin red.
 */

/** Una subcategoría de la wallet que el modelo puede elegir. */
export interface CategoryOption {
  subcategoryId: string;
  category: string;
  subcategory: string;
}

/**
 * Lo que Claude DEBE devolver (salidas estructuradas: la API garantiza esta
 * forma). Los `describe` viajan en el esquema y le explican cada campo al
 * modelo. Todo lo que no sepa va en null: nunca debe inventar.
 */
export const RawDraftSchema = z.object({
  type: z
    .enum(['EXPENSE', 'INCOME'])
    .describe(
      'EXPENSE si es un gasto o pago; INCOME si es un ingreso (sueldo, reembolso, venta).',
    ),
  amount: z
    .number()
    .nullable()
    .describe(
      'Monto en pesos chilenos, sin decimales. null si la frase no lo dice.',
    ),
  date: z
    .string()
    .nullable()
    .describe(
      'Fecha del movimiento en formato YYYY-MM-DD. null si la frase no la dice.',
    ),
  subcategoryId: z
    .string()
    .nullable()
    .describe(
      'El id de la subcategoría de la lista que mejor calza. null si ninguna calza.',
    ),
  description: z
    .string()
    .describe(
      'Descripción corta (2 a 5 palabras) para la transacción, en español.',
    ),
});
export type RawDraft = z.infer<typeof RawDraftSchema>;

/** El borrador ya limpio que recibe el frontend. */
export interface TransactionDraft {
  type: 'EXPENSE' | 'INCOME';
  amount: number | null;
  /** 'YYYY-MM-DD'. Siempre presente: si el modelo no la sabe, es hoy. */
  date: string;
  subcategoryId: string | null;
  description: string;
}

/** Largo máximo de la descripción (el mismo que acepta el formulario). */
export const MAX_DESCRIPTION_LENGTH = 100;

/**
 * Instrucciones para el modelo: quién es, qué fecha es hoy (no la sabe) y qué
 * subcategorías existen en ESTA wallet. `today` en formato 'YYYY-MM-DD'.
 */
export function buildSystemPrompt(
  options: CategoryOption[],
  today: string,
): string {
  const list = options.length
    ? options
        .map((o) => `- ${o.subcategoryId}: ${o.category} → ${o.subcategory}`)
        .join('\n')
    : '(la wallet todavía no tiene subcategorías: usa null)';

  return `Conviertes una frase de un usuario chileno en un borrador de transacción para su app de finanzas personales. El usuario revisa el borrador antes de guardarlo.

Hoy es ${today}. Resuelve las fechas relativas ("ayer", "el lunes", "el 5") contra esta fecha; si la frase no dice cuándo, usa null.

Montos en pesos chilenos, sin decimales: "lucas" son miles ("15 lucas" = 15000), "palos" son millones ("2 palos" = 2000000) y "15k" = 15000. Si la frase no dice el monto, usa null.

Elige la subcategoría que mejor calce de esta lista (id: categoría → subcategoría). Usa exactamente uno de estos ids, o null si ninguna calza bien. Nunca inventes un id.
${list}`;
}

/**
 * No se confía ciegamente en el modelo: una subcategoría que no es de la
 * wallet se descarta, un monto inválido queda vacío, una fecha inválida o
 * futura pasa a ser hoy y la descripción se recorta.
 */
export function sanitizeDraft(
  raw: RawDraft,
  context: { options: CategoryOption[]; today: string },
): TransactionDraft {
  const option = context.options.find(
    (o) => o.subcategoryId === raw.subcategoryId,
  );

  const amount =
    raw.amount !== null && Number.isFinite(raw.amount) && raw.amount > 0
      ? Math.round(raw.amount)
      : null;

  // 'YYYY-MM-DD' se compara bien como texto; hoy o antes.
  const date =
    raw.date !== null && isIsoDay(raw.date) && raw.date <= context.today
      ? raw.date
      : context.today;

  const description =
    raw.description.trim().slice(0, MAX_DESCRIPTION_LENGTH) ||
    option?.subcategory ||
    '';

  return {
    type: raw.type,
    amount,
    date,
    subcategoryId: option?.subcategoryId ?? null,
    description,
  };
}

/** 'YYYY-MM-DD' de un día que existe (descarta "2026-02-30"). */
function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
