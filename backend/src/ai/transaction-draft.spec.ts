import {
  buildSystemPrompt,
  CategoryOption,
  MAX_DESCRIPTION_LENGTH,
  RawDraft,
  sanitizeDraft,
} from './transaction-draft';

const SUPER = 'sub-super-0000';
const SUELDO = 'sub-sueldo-0000';

const options: CategoryOption[] = [
  { subcategoryId: SUPER, category: 'Comida', subcategory: 'Supermercado' },
  { subcategoryId: SUELDO, category: 'Ingresos', subcategory: 'Sueldo' },
];
const TODAY = '2026-12-08';
const context = { options, today: TODAY };

const raw = (override: Partial<RawDraft> = {}): RawDraft => ({
  type: 'EXPENSE',
  amount: 15000,
  date: '2026-12-07',
  subcategoryId: SUPER,
  description: 'Súper',
  ...override,
});

describe('sanitizeDraft — no se confía ciegamente en el modelo', () => {
  it('un borrador correcto pasa tal cual', () => {
    expect(sanitizeDraft(raw(), context)).toEqual({
      type: 'EXPENSE',
      amount: 15000,
      date: '2026-12-07',
      subcategoryId: SUPER,
      description: 'Súper',
    });
  });

  describe('subcategoría', () => {
    it('una que no es de la wallet (inventada o ajena) se descarta', () => {
      const draft = sanitizeDraft(
        raw({ subcategoryId: 'otra-wallet' }),
        context,
      );
      expect(draft.subcategoryId).toBeNull();
    });

    it('null se mantiene null (el usuario la elige en el formulario)', () => {
      expect(
        sanitizeDraft(raw({ subcategoryId: null }), context).subcategoryId,
      ).toBeNull();
    });
  });

  describe('monto', () => {
    it.each([
      ['cero', 0],
      ['negativo', -5000],
      ['no numérico', Number.NaN],
      ['infinito', Number.POSITIVE_INFINITY],
    ])('%s → queda vacío', (_, amount) => {
      expect(sanitizeDraft(raw({ amount }), context).amount).toBeNull();
    });

    it('null se mantiene null', () => {
      expect(sanitizeDraft(raw({ amount: null }), context).amount).toBeNull();
    });

    it('con decimales se redondea a pesos', () => {
      expect(sanitizeDraft(raw({ amount: 14999.6 }), context).amount).toBe(
        15000,
      );
    });
  });

  describe('fecha', () => {
    it('sin fecha → hoy', () => {
      expect(sanitizeDraft(raw({ date: null }), context).date).toBe(TODAY);
    });

    it.each([
      ['texto cualquiera', 'ayer'],
      ['formato chileno', '07-12-2026'],
      ['día que no existe', '2026-02-30'],
    ])('inválida (%s) → hoy', (_, date) => {
      expect(sanitizeDraft(raw({ date }), context).date).toBe(TODAY);
    });

    it('futura → hoy (un gasto que ya ocurrió no puede ser de mañana)', () => {
      expect(sanitizeDraft(raw({ date: '2026-12-09' }), context).date).toBe(
        TODAY,
      );
    });

    it('hoy se mantiene', () => {
      expect(sanitizeDraft(raw({ date: TODAY }), context).date).toBe(TODAY);
    });

    it('del mes pasado se mantiene', () => {
      expect(sanitizeDraft(raw({ date: '2026-11-30' }), context).date).toBe(
        '2026-11-30',
      );
    });
  });

  describe('descripción', () => {
    it('se le quitan los espacios de los bordes', () => {
      expect(
        sanitizeDraft(raw({ description: '  Súper  ' }), context).description,
      ).toBe('Súper');
    });

    it('se recorta al largo máximo', () => {
      const long = 'a'.repeat(MAX_DESCRIPTION_LENGTH + 50);
      expect(
        sanitizeDraft(raw({ description: long }), context).description,
      ).toHaveLength(MAX_DESCRIPTION_LENGTH);
    });

    it('vacía → el nombre de la subcategoría elegida', () => {
      expect(
        sanitizeDraft(raw({ description: '   ' }), context).description,
      ).toBe('Supermercado');
    });
  });

  it('un ingreso se mantiene como ingreso', () => {
    const draft = sanitizeDraft(
      raw({ type: 'INCOME', subcategoryId: SUELDO, description: 'Sueldo' }),
      context,
    );
    expect(draft.type).toBe('INCOME');
    expect(draft.subcategoryId).toBe(SUELDO);
  });
});

describe('buildSystemPrompt — lo que el modelo necesita saber', () => {
  const prompt = () => buildSystemPrompt(options, TODAY);

  it('incluye la fecha de hoy (el modelo no sabe qué día es)', () => {
    expect(prompt()).toContain(TODAY);
  });

  it('lista cada subcategoría de la wallet con su id y su categoría', () => {
    expect(prompt()).toContain(SUPER);
    expect(prompt()).toContain('Comida → Supermercado');
    expect(prompt()).toContain(SUELDO);
    expect(prompt()).toContain('Ingresos → Sueldo');
  });

  it('explica las "lucas" chilenas', () => {
    expect(prompt().toLowerCase()).toContain('lucas');
  });
});
