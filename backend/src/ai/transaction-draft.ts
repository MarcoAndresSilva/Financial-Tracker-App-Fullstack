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
  // Paso 95: cuando nada calza, el modelo PROPONE un nombre; no crea nada.
  newCategory: z
    .string()
    .nullable()
    .describe(
      'Solo si NINGUNA categoría de la lista tiene relación: nombre corto (1 o 2 palabras) para una categoría nueva, por ejemplo "Vicios" o "Mascotas". Si la propones, propón también newSubcategory. null si elegiste una categoría.',
    ),
  newSubcategory: z
    .string()
    .nullable()
    .describe(
      'Solo si ninguna subcategoría calza: nombre corto (1 o 2 palabras) para una subcategoría nueva dentro de la categoría elegida o de la nueva, por ejemplo "Cigarros" o "Pasajes". null si elegiste una subcategoría.',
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
  /** Qué crear si nada calza (Paso 95). null si no hay nada que proponer. */
  suggestion: CategorySuggestion | null;
}

/**
 * Una categoría y/o subcategoría que el usuario puede crear con un clic
 * (Paso 95). Con `categoryId`, la categoría ya existe y solo falta la
 * subcategoría ("Crear 'Pasajes' en Transporte"); sin él, se crean las dos
 * ("Crear 'Vicios → Cigarros'").
 */
export interface CategorySuggestion {
  categoryId: string | null;
  category: string;
  subcategory: string;
}

/** Largo máximo del nombre de una categoría o subcategoría propuesta. */
export const MAX_SUGGESTED_NAME_LENGTH = 40;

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

Si ninguna subcategoría calza, propón en newSubcategory un nombre corto para crearla ("Pasajes" dentro de Transporte). Si además ninguna categoría tiene relación, deja categoryId en null y propón en newCategory un nombre corto y general para crearla ("Vicios" para "cigarros") y, SIEMPRE junto con ella, una subcategoría en newSubcategory ("Cigarros"): una transacción necesita las dos. No se crea nada solo: el usuario decide con un clic. Si elegiste una subcategoría de la lista, deja ambos en null.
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
  const { categories, options } = context;
  const newCategory = cleanName(raw.newCategory);
  const newSubcategory = cleanName(raw.newSubcategory);

  // Si la subcategoría es válida, manda SU categoría; si no, se acepta la
  // categoría solo si es de esta wallet. Y si el modelo "propone" una
  // categoría que ya existe, se usa la existente: nunca dos "Transporte".
  let option = options.find((o) => o.subcategoryId === raw.subcategoryId);
  const category =
    categories.find((c) => c.categoryId === option?.categoryId) ??
    categories.find((c) => c.categoryId === raw.categoryId) ??
    (newCategory
      ? categories.find((c) => sameName(c.name, newCategory))
      : undefined);

  // Lo mismo con una "subcategoría nueva" que ya existe en esa categoría.
  if (!option && category && newSubcategory) {
    option = options.find(
      (o) =>
        o.categoryId === category.categoryId &&
        sameName(o.subcategory, newSubcategory),
    );
  }

  const suggestion = suggest({ option, category, newCategory, newSubcategory });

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
    suggestion?.subcategory ||
    '';

  return {
    type: raw.type,
    amount,
    date,
    categoryId: category?.categoryId ?? null,
    subcategoryId: option?.subcategoryId ?? null,
    description,
    suggestion,
  };
}

/**
 * Qué ofrecer crear (Paso 95). Nada si ya hay subcategoría; si no, hace falta
 * siempre el nombre de la subcategoría (una transacción la necesita) y una
 * categoría: la elegida o una nueva con nombre.
 */
function suggest(input: {
  option: CategoryOption | undefined;
  category: CategoryChoice | undefined;
  newCategory: string | null;
  newSubcategory: string | null;
}): CategorySuggestion | null {
  const { option, category, newCategory, newSubcategory } = input;
  if (option || !newSubcategory) return null;
  if (category) {
    return {
      categoryId: category.categoryId,
      category: category.name,
      subcategory: newSubcategory,
    };
  }
  if (!newCategory) return null;
  return {
    categoryId: null,
    category: newCategory,
    subcategory: newSubcategory,
  };
}

/** "  vicios " → "Vicios"; vacío → null; recortado al largo máximo. */
function cleanName(value: string | null): string | null {
  const trimmed = value?.trim().slice(0, MAX_SUGGESTED_NAME_LENGTH) ?? '';
  return trimmed ? trimmed[0].toUpperCase() + trimmed.slice(1) : null;
}

/** "Supermércado" y "supermercado" son el mismo nombre. */
function sameName(a: string, b: string): boolean {
  const plain = (v: string) =>
    v
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
  return plain(a) === plain(b);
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
