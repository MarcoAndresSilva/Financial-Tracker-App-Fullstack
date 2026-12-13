import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { App } from 'supertest/types';
import { createTestApp, resetDatabase } from './helpers/test-app';
import { bearer, createUser, TestUser } from './helpers/factories';
import {
  AiUnavailableError,
  ExtractInput,
} from '../src/ai/transaction-extractor';
import { RawDraft } from '../src/ai/transaction-draft';

/**
 * "AÑADIR CON IA" (Paso 92): POST /ai/transaction-draft
 *
 * Claude se reemplaza por una función falsa: el test decide qué "responde el
 * modelo" y revisa qué se le envió. Lo que se prueba es todo lo que rodea al
 * modelo: permisos, qué categorías se le ofrecen, la limpieza del resultado y
 * qué pasa si el asistente no está disponible.
 */
describe('Añadir con IA (e2e)', () => {
  let app: INestApplication<App>;
  let user: TestUser;
  let walletId: string;
  let superId: string;
  let sueldoId: string;
  let comidaId: string;
  let ingresosId: string;
  let otherWalletSubId: string;
  let otherWalletCatId: string;
  let transporteId: string;

  // --- Claude falso, controlado por cada test ---
  let nextResponse: () => Promise<RawDraft>;
  let lastInput: ExtractInput | null;
  const fakeExtract = (input: ExtractInput) => {
    lastInput = input;
    return nextResponse();
  };
  const respond = (override: Partial<RawDraft> = {}) => {
    nextResponse = () =>
      Promise.resolve({
        type: 'EXPENSE',
        amount: 15000,
        date: '2026-12-07',
        categoryId: comidaId,
        subcategoryId: superId,
        description: 'Súper',
        newCategory: null,
        newSubcategory: null,
        ...override,
      });
  };

  const api = () => request(app.getHttpServer());
  const auth = () => bearer(user.token);
  const draft = (text: string, wallet = walletId) =>
    api()
      .post('/ai/transaction-draft')
      .set(auth())
      .send({ walletId: wallet, text });

  const createSub = async (
    token: string,
    wallet: string,
    category: string,
    sub: string,
  ) => {
    const cat = await api()
      .post('/categories')
      .set(bearer(token))
      .send({ name: category, walletId: wallet })
      .expect(201);
    const subcategory = await api()
      .post('/subcategories')
      .set(bearer(token))
      .send({ name: sub, categoryId: cat.body.id })
      .expect(201);
    return {
      subcategoryId: subcategory.body.id as string,
      categoryId: cat.body.id as string,
    };
  };

  beforeAll(async () => {
    app = await createTestApp({ extract: fakeExtract });
    await resetDatabase(app);
    user = await createUser(app, 'Marco');
    walletId = user.personalWalletId;
    ({ subcategoryId: superId, categoryId: comidaId } = await createSub(
      user.token,
      walletId,
      'Comida',
      'Supermercado',
    ));
    ({ subcategoryId: sueldoId, categoryId: ingresosId } = await createSub(
      user.token,
      walletId,
      'Ingresos',
      'Sueldo',
    ));

    // Otra persona con su propia subcategoría: nunca debe ofrecérsele al modelo.
    const other = await createUser(app, 'Beto');
    ({ subcategoryId: otherWalletSubId, categoryId: otherWalletCatId } =
      await createSub(other.token, other.personalWalletId, 'Secreto', 'Ajena'));

    // Una categoría todavía SIN subcategorías ("pasajes de bus" → Transporte).
    const transporte = await api()
      .post('/categories')
      .set(auth())
      .send({ name: 'Transporte', walletId })
      .expect(201);
    transporteId = transporte.body.id;
  });

  beforeEach(() => {
    lastInput = null;
    respond();
  });

  afterAll(async () => {
    await app.close();
  });

  it('devuelve el borrador del modelo, listo para el formulario', async () => {
    const res = await draft('gasté 15 lucas en el súper ayer').expect(201);
    expect(res.body).toEqual({
      type: 'EXPENSE',
      amount: 15000,
      date: '2026-12-07',
      categoryId: comidaId,
      subcategoryId: superId,
      description: 'Súper',
      suggestion: null,
    });
  });

  it('le envía al modelo la frase, hoy en Chile y SOLO las subcategorías de esa wallet', async () => {
    await draft('gasté 15 lucas en el súper ayer').expect(201);

    expect(lastInput.text).toBe('gasté 15 lucas en el súper ayer');
    // Quién escribe: "me pagaron" → la subcategoría con su nombre.
    expect(lastInput.userName).toBe('Marco');
    expect(lastInput.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(lastInput.options).toEqual(
      expect.arrayContaining([
        {
          subcategoryId: superId,
          categoryId: comidaId,
          category: 'Comida',
          subcategory: 'Supermercado',
        },
        {
          subcategoryId: sueldoId,
          categoryId: ingresosId,
          category: 'Ingresos',
          subcategory: 'Sueldo',
        },
      ]),
    );
    const offered = lastInput.options.map((o) => o.subcategoryId);
    expect(offered).not.toContain(otherWalletSubId);

    // Todas las categorías de la wallet, también las que no tienen subcategorías.
    expect(lastInput.categories).toEqual(
      expect.arrayContaining([
        { categoryId: comidaId, name: 'Comida' },
        { categoryId: transporteId, name: 'Transporte' },
      ]),
    );
    expect(lastInput.categories.map((c) => c.categoryId)).not.toContain(
      otherWalletCatId,
    );
  });

  it('si ninguna subcategoría calza, propone la categoría (la subcategoría la elige el usuario)', async () => {
    respond({ categoryId: transporteId, subcategoryId: null });
    const res = await draft('pasajes de bus 10 lucas').expect(201);
    expect(res.body.categoryId).toBe(transporteId);
    expect(res.body.subcategoryId).toBeNull();
  });

  it('si nada calza, propone qué crear… pero no crea nada (Paso 95)', async () => {
    respond({
      categoryId: null,
      subcategoryId: null,
      newCategory: 'Vicios',
      newSubcategory: 'Cigarros',
    });
    const res = await draft('15 lucas en cigarros').expect(201);
    expect(res.body.suggestion).toEqual({
      categoryId: null,
      category: 'Vicios',
      subcategory: 'Cigarros',
    });

    // Crear es decisión del usuario: el endpoint solo propone.
    const categories = await api()
      .get('/categories')
      .query({ walletId })
      .set(auth())
      .expect(200);
    const names = (categories.body as { name: string }[]).map((c) => c.name);
    expect(names).not.toContain('Vicios');
  });

  it('si el modelo elige una subcategoría ajena, se descarta', async () => {
    respond({ subcategoryId: otherWalletSubId, categoryId: otherWalletCatId });
    const res = await draft('algo').expect(201);
    expect(res.body.subcategoryId).toBeNull();
    expect(res.body.categoryId).toBeNull();
  });

  it('no crea ninguna transacción: solo propone', async () => {
    await draft('gasté 15 lucas en el súper ayer').expect(201);
    const txs = await api()
      .get('/transactions')
      .query({ walletId })
      .set(auth())
      .expect(200);
    const list = Array.isArray(txs.body) ? txs.body : txs.body.data;
    expect(list).toHaveLength(0);
  });

  it('si el asistente no está disponible → 503 con un mensaje para el usuario', async () => {
    nextResponse = () => Promise.reject(new AiUnavailableError('sin API key'));
    const res = await draft('gasté 15 lucas').expect(503);
    expect(res.body.message).toContain('asistente');
  });

  it('un error inesperado del modelo también es 503 (no un 500)', async () => {
    nextResponse = () => Promise.reject(new Error('socket hang up'));
    await draft('gasté 15 lucas').expect(503);
  });

  describe('validaciones', () => {
    it.each([
      ['sin texto', { text: undefined }, 'text'],
      ['con texto vacío', { text: '   ' }, 'text'],
      ['con más de 300 caracteres', { text: 'a'.repeat(301) }, 'text'],
      ['sin wallet', { walletId: undefined }, 'walletId'],
    ])(
      'rechaza la petición %s → 400 y no llama al modelo',
      async (_, override, field) => {
        const res = await api()
          .post('/ai/transaction-draft')
          .set(auth())
          .send({ walletId, text: 'gasté 15 lucas', ...override })
          .expect(400);
        expect(JSON.stringify(res.body.message)).toContain(field);
        expect(lastInput).toBeNull();
      },
    );
  });

  it('sin sesión → 401', async () => {
    await api()
      .post('/ai/transaction-draft')
      .send({ walletId, text: 'gasté 15 lucas' })
      .expect(401);
  });
});
