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

/** Una categoría de la wallet (también las que no tienen subcategorías). */
export interface CategoryChoice {
  categoryId: string;
  name: string;
}

/** Una subcategoría de la wallet que el modelo puede elegir. */
export interface CategoryOption {
  subcategoryId: string;
  /** No se le muestra al modelo: va en el borrador para el formulario. */
  categoryId: string;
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
  categoryId: z
    .string()
    .nullable()
    .describe(
      'El id de la categoría que mejor calza. Elígela aunque ninguna de sus subcategorías calce. null solo si ninguna categoría tiene relación.',
    ),
  subcategoryId: z
    .string()
    .nullable()
    .describe(
      'El id de la subcategoría que mejor calza, dentro de la categoría elegida. null si ninguna calza: el usuario la elige.',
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
  /** La categoría de la subcategoría elegida (el formulario la necesita). */
  categoryId: string | null;
  subcategoryId: string | null;
  description: string;
}

/** Largo máximo de la descripción (el mismo que acepta el formulario). */
export const MAX_DESCRIPTION_LENGTH = 100;

/**
 * Instrucciones para el modelo: quién es, qué fecha es hoy (no la sabe) y qué
 * subcategorías existen en ESTA wallet. `today` en formato 'YYYY-MM-DD'.
 */
export function buildSystemPrompt(context: {
  categories: CategoryChoice[];
  options: CategoryOption[];
  today: string;
  /** Quién escribe: resuelve "me pagaron" entre "Sueldo Marco" y "Sueldo Camila". */
  userName: string | null;
}): string {
  const { categories, options, today, userName } = context;
  // En una wallet compartida hay subcategorías con nombres de personas: sin
  // saber quién escribe, "me pagaron" no distingue el sueldo de cada uno.
  const who = userName
    ? `\n\nQuien escribe se llama ${userName}. Si la frase está en primera persona ("me pagaron", "gasté", "mi sueldo") y hay subcategorías con nombres de personas (por ejemplo, un sueldo para cada uno), elige la de quien escribe.`
    : '';
  // Agrupado: cada categoría con sus subcategorías debajo. Así el modelo ve
  // también las categorías vacías y entiende qué subcategoría es de cuál.
  const list = categories.length
    ? categories
        .map((c) => {
          const subs = options
            .filter((o) => o.categoryId === c.categoryId)
            .map((o) => `    - ${o.subcategoryId}: ${o.subcategory}`);
          return [
            `- ${c.categoryId}: ${c.name}`,
            ...(subs.length ? subs : ['    (sin subcategorías)']),
          ].join('\n');
        })
        .join('\n')
    : '(la wallet todavía no tiene categorías: usa null)';

  return `Conviertes una frase de un usuario chileno en un borrador de transacción para su app de finanzas personales. El usuario revisa el borrador antes de guardarlo.${who}

Hoy es ${today}. Resuelve las fechas relativas ("ayer", "el lunes", "el 5") contra esta fecha; si la frase no dice cuándo, usa null.

Montos en pesos chilenos, sin decimales: "lucas" son miles ("15 lucas" = 15000), "palos" son millones ("2 palos" = 2000000) y "15k" = 15000. Si la frase no dice el monto, usa null.

Clasifica el movimiento con estas categorías de la wallet (id: nombre) y sus subcategorías (id: nombre). Razona por el significado, no por palabras exactas: "pasajes de bus" o "uber" son Transporte; "el súper" o "la feria", Comida. Elige la categoría que mejor calce aunque ninguna de sus subcategorías calce, y en ese caso deja la subcategoría en null. Usa exactamente estos ids; nunca inventes uno.
${list}`;
}

/**
 * No se confía ciegamente en el modelo: una subcategoría o categoría que no es
 * de la wallet se descarta, un monto inválido queda vacío, una fecha inválida
 * o futura pasa a ser hoy y la descripción se recorta.
 */
export function sanitizeDraft(
  raw: RawDraft,
  context: {
    categories: CategoryChoice[];
    options: CategoryOption[];
    today: string;
  },
): TransactionDraft {
  const option = context.options.find(
    (o) => o.subcategoryId === raw.subcategoryId,
  );
  // Si la subcategoría es válida, manda SU categoría; si no, se acepta la
  // categoría solo si es de esta wallet.
  const categoryId =
    option?.categoryId ??
    context.categories.find((c) => c.categoryId === raw.categoryId)
      ?.categoryId ??
    null;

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
    categoryId,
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
