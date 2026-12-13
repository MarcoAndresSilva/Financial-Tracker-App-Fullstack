import { Injectable } from '@nestjs/common';
import { ExtractInput } from './transaction-extractor';
import { RawDraft } from './transaction-draft';

/**
 * Claude FALSO para el stack de Playwright (Paso 93), activado con
 * AI_FAKE_EXTRACTOR=1. Los tests de navegador levantan el backend real y no
 * deben gastar créditos ni depender de internet, así que esta versión
 * "entiende" frases con reglas fijas:
 *   - monto: el primer número; "lucas", "luca", "k" o "mil" lo multiplican por 1000;
 *   - subcategoría: la primera cuyo nombre aparece en la frase; si ninguna,
 *     la categoría cuyo nombre aparezca (la subcategoría la elige el usuario);
 *   - ingreso si la frase dice "sueldo", "ingreso" o "recibí";
 *   - fecha: ayer si la frase dice "ayer", si no hoy;
 *   - si ninguna subcategoría calza (Paso 95), propone como subcategoría la
 *     primera palabra "de contenido" de la frase ("15 lucas en cigarros" →
 *     Cigarros) y, si tampoco calza una categoría, la categoría "Otros".
 * Nunca se usa en producción: solo lo activa playwright.config.ts.
 */
@Injectable()
export class FakeTransactionExtractor {
  extract({
    text,
    categories,
    options,
    today,
  }: ExtractInput): Promise<RawDraft> {
    const plain = normalize(text);

    const match = plain.match(/(\d+(?:[.,]\d+)?)\s*(lucas|luca|k|mil)?/);
    const amount = match
      ? Number(match[1].replace(',', '.')) * (match[2] ? 1000 : 1)
      : null;

    const option = options.find((o) =>
      plain.includes(normalize(o.subcategory)),
    );

    const category = option
      ? undefined
      : categories.find((c) => plain.includes(normalize(c.name)));

    return Promise.resolve({
      type: /sueldo|ingreso|recibi/.test(plain) ? 'INCOME' : 'EXPENSE',
      amount,
      date: plain.includes('ayer') ? previousDay(today) : today,
      categoryId: option?.categoryId ?? category?.categoryId ?? null,
      subcategoryId: option?.subcategoryId ?? null,
      description: option?.subcategory ?? category?.name ?? 'Movimiento',
      newCategory: option || category ? null : 'Otros',
      newSubcategory: option ? null : contentWord(plain, category?.name),
    });
  }
}

/** Palabras que no nombran en qué se gastó. */
const FILLER = new Set(['lucas', 'luca', 'gaste', 'pague', 'compre', 'para']);

/** La primera palabra de 4+ letras que no es relleno ni la categoría. */
function contentWord(plain: string, category?: string): string | null {
  const skip = category ? normalize(category) : '';
  const word = plain
    .split(/[^a-zñ]+/)
    .find((w) => w.length >= 4 && !FILLER.has(w) && w !== skip);
  return word ? word[0].toUpperCase() + word.slice(1) : null;
}

/** Minúsculas y sin tildes: "Súper" → "super". */
function normalize(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function previousDay(isoDay: string): string {
  const date = new Date(`${isoDay}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
