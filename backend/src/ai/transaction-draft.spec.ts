import {
  buildSystemPrompt,
  CategoryChoice,
  CategoryOption,
  MAX_DESCRIPTION_LENGTH,
  MAX_SUGGESTED_NAME_LENGTH,
  RawDraft,
  sanitizeDraft,
} from './transaction-draft';

const SUPER = 'sub-super-0000';
const SUELDO = 'sub-sueldo-0000';

const options: CategoryOption[] = [
  {
    subcategoryId: SUPER,
    categoryId: 'cat-comida',
    category: 'Comida',
    subcategory: 'Supermercado',
  },
  {
    subcategoryId: SUELDO,
    categoryId: 'cat-ingresos',
    category: 'Ingresos',
    subcategory: 'Sueldo',
  },
];
// Todas las categorías de la wallet: Transporte todavía no tiene subcategorías.
const categories: CategoryChoice[] = [
  { categoryId: 'cat-comida', name: 'Comida' },
  { categoryId: 'cat-ingresos', name: 'Ingresos' },
  { categoryId: 'cat-transporte', name: 'Transporte' },
];
const TODAY = '2026-12-08';
const context = { categories, options, today: TODAY };

const raw = (override: Partial<RawDraft> = {}): RawDraft => ({
  type: 'EXPENSE',
  amount: 15000,
  date: '2026-12-07',
  categoryId: 'cat-comida',
  subcategoryId: SUPER,
  description: 'Súper',
  newCategory: null,
  newSubcategory: null,
  ...override,
});

describe('sanitizeDraft — no se confía ciegamente en el modelo', () => {
  it('un borrador correcto pasa tal cual', () => {
    expect(sanitizeDraft(raw(), context)).toEqual({
      type: 'EXPENSE',
      amount: 15000,
      date: '2026-12-07',
      // El formulario necesita la categoría para cargar sus subcategorías.
      categoryId: 'cat-comida',
      subcategoryId: SUPER,
      description: 'Súper',
      suggestion: null,
    });
  });

  describe('categoría sin subcategoría que calce ("pasajes de bus")', () => {
    it('se mantiene la categoría y la subcategoría queda para el usuario', () => {
      const draft = sanitizeDraft(
        raw({ categoryId: 'cat-transporte', subcategoryId: null }),
        context,
      );
      expect(draft.categoryId).toBe('cat-transporte');
      expect(draft.subcategoryId).toBeNull();
    });

    it('una categoría que no es de la wallet se descarta', () => {
      const draft = sanitizeDraft(
        raw({ categoryId: 'cat-ajena', subcategoryId: null }),
        context,
      );
      expect(draft.categoryId).toBeNull();
    });

    it('si la subcategoría es válida, manda SU categoría (aunque el modelo diga otra)', () => {
      const draft = sanitizeDraft(
        raw({ categoryId: 'cat-ingresos', subcategoryId: SUPER }),
        context,
      );
      expect(draft.categoryId).toBe('cat-comida');
    });

    it('subcategoría ajena + categoría válida → queda la categoría', () => {
      const draft = sanitizeDraft(
        raw({ categoryId: 'cat-transporte', subcategoryId: 'otra-wallet' }),
        context,
      );
      expect(draft.categoryId).toBe('cat-transporte');
      expect(draft.subcategoryId).toBeNull();
    });
  });

  describe('subcategoría', () => {
    it('una que no es de la wallet (inventada o ajena) se descarta', () => {
      const draft = sanitizeDraft(
        raw({ subcategoryId: 'otra-wallet', categoryId: null }),
        context,
      );
      expect(draft.subcategoryId).toBeNull();
      expect(draft.categoryId).toBeNull();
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
    expect(draft.categoryId).toBe('cat-ingresos');
  });
});

describe('sanitizeDraft — proponer qué crear cuando nada calza (Paso 95)', () => {
  const nothingFits = (override: Partial<RawDraft> = {}) =>
    raw({ categoryId: null, subcategoryId: null, ...override });

  it('categoría y subcategoría nuevas: "15 lucas en cigarros" → Vicios → Cigarros', () => {
    const draft = sanitizeDraft(
      nothingFits({ newCategory: 'Vicios', newSubcategory: 'Cigarros' }),
      context,
    );
    expect(draft.suggestion).toEqual({
      categoryId: null,
      category: 'Vicios',
      subcategory: 'Cigarros',
    });
    expect(draft.categoryId).toBeNull();
    expect(draft.subcategoryId).toBeNull();
  });

  it('solo subcategoría nueva dentro de una categoría que existe: "Pasajes" en Transporte', () => {
    const draft = sanitizeDraft(
      raw({
        categoryId: 'cat-transporte',
        subcategoryId: null,
        newSubcategory: 'Pasajes',
      }),
      context,
    );
    expect(draft.categoryId).toBe('cat-transporte');
    expect(draft.suggestion).toEqual({
      categoryId: 'cat-transporte',
      category: 'Transporte',
      subcategory: 'Pasajes',
    });
  });

  it('si el modelo ya eligió una subcategoría, no se propone nada', () => {
    const draft = sanitizeDraft(
      raw({ newCategory: 'Vicios', newSubcategory: 'Cigarros' }),
      context,
    );
    expect(draft.subcategoryId).toBe(SUPER);
    expect(draft.suggestion).toBeNull();
  });

  it('una "categoría nueva" que ya existe (sin importar mayúsculas ni tildes) se usa la existente', () => {
    const draft = sanitizeDraft(
      nothingFits({ newCategory: 'TRANSPORTE', newSubcategory: 'Pasajes' }),
      context,
    );
    expect(draft.categoryId).toBe('cat-transporte');
    expect(draft.suggestion).toEqual({
      categoryId: 'cat-transporte',
      category: 'Transporte',
      subcategory: 'Pasajes',
    });
  });

  it('una "subcategoría nueva" que ya existe en la categoría se elige, sin proponer nada', () => {
    const draft = sanitizeDraft(
      nothingFits({ categoryId: 'cat-comida', newSubcategory: 'supermércado' }),
      context,
    );
    expect(draft.subcategoryId).toBe(SUPER);
    expect(draft.categoryId).toBe('cat-comida');
    expect(draft.suggestion).toBeNull();
  });

  it('los nombres se limpian: sin espacios de borde, primera letra en mayúscula y largo máximo', () => {
    const long = 'x'.repeat(MAX_SUGGESTED_NAME_LENGTH + 10);
    const draft = sanitizeDraft(
      nothingFits({ newCategory: '  vicios ', newSubcategory: long }),
      context,
    );
    expect(draft.suggestion?.category).toBe('Vicios');
    expect(draft.suggestion?.subcategory).toHaveLength(
      MAX_SUGGESTED_NAME_LENGTH,
    );
  });

  it('sin nombre de subcategoría no hay propuesta (una transacción necesita subcategoría)', () => {
    const draft = sanitizeDraft(
      nothingFits({ newCategory: 'Vicios', newSubcategory: '   ' }),
      context,
    );
    expect(draft.suggestion).toBeNull();
  });

  it('una categoría nueva sin categoría elegida ni nombre propuesto no propone nada', () => {
    const draft = sanitizeDraft(
      nothingFits({ newCategory: null, newSubcategory: 'Cigarros' }),
      context,
    );
    expect(draft.suggestion).toBeNull();
  });

  it('descripción vacía → el nombre de la subcategoría propuesta', () => {
    const draft = sanitizeDraft(
      nothingFits({
        description: '',
        newCategory: 'Vicios',
        newSubcategory: 'Cigarros',
      }),
      context,
    );
    expect(draft.description).toBe('Cigarros');
  });
});

describe('buildSystemPrompt — lo que el modelo necesita saber', () => {
  const prompt = () =>
    buildSystemPrompt({ categories, options, today: TODAY, userName: 'Marco' });

  it('incluye la fecha de hoy (el modelo no sabe qué día es)', () => {
    expect(prompt()).toContain(TODAY);
  });

  it('agrupa cada subcategoría, con su id, bajo su categoría', () => {
    const p = prompt();
    expect(p).toContain('cat-comida: Comida');
    expect(p).toContain(`${SUPER}: Supermercado`);
    expect(p).toContain('cat-ingresos: Ingresos');
    expect(p).toContain(`${SUELDO}: Sueldo`);
    // Supermercado aparece después de Comida y antes de Ingresos.
    expect(p.indexOf(SUPER)).toBeGreaterThan(p.indexOf('cat-comida'));
    expect(p.indexOf(SUPER)).toBeLessThan(p.indexOf('cat-ingresos'));
  });

  it('lista también las categorías SIN subcategorías, con su id', () => {
    expect(prompt()).toContain('cat-transporte');
    expect(prompt()).toContain('Transporte');
  });

  it('dice quién escribe, para resolver "me pagaron" entre "Sueldo Marco" y "Sueldo Camila"', () => {
    const p = prompt();
    expect(p).toContain('Marco');
    expect(p.toLowerCase()).toContain('primera persona');
  });

  it('sin nombre del usuario, no inventa uno', () => {
    const p = buildSystemPrompt({
      categories,
      options,
      today: TODAY,
      userName: null,
    });
    expect(p.toLowerCase()).not.toContain('primera persona');
  });

  it('explica las "lucas" chilenas', () => {
    expect(prompt().toLowerCase()).toContain('lucas');
  });

  it('explica cuándo proponer una categoría o subcategoría nueva (y que no se crea sola)', () => {
    const p = prompt();
    expect(p).toContain('newCategory');
    expect(p).toContain('newSubcategory');
  });
});
