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
  let otherWalletSubId: string;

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
        subcategoryId: superId,
        description: 'Súper',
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
    return subcategory.body.id as string;
  };

  beforeAll(async () => {
    app = await createTestApp({ extract: fakeExtract });
    await resetDatabase(app);
    user = await createUser(app, 'Marco');
    walletId = user.personalWalletId;
    superId = await createSub(user.token, walletId, 'Comida', 'Supermercado');
    sueldoId = await createSub(user.token, walletId, 'Ingresos', 'Sueldo');

    // Otra persona con su propia subcategoría: nunca debe ofrecérsele al modelo.
    const other = await createUser(app, 'Beto');
    otherWalletSubId = await createSub(
      other.token,
      other.personalWalletId,
      'Secreto',
      'Ajena',
    );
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
      subcategoryId: superId,
      description: 'Súper',
    });
  });

  it('le envía al modelo la frase, hoy en Chile y SOLO las subcategorías de esa wallet', async () => {
    await draft('gasté 15 lucas en el súper ayer').expect(201);

    expect(lastInput.text).toBe('gasté 15 lucas en el súper ayer');
    expect(lastInput.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(lastInput.options).toEqual(
      expect.arrayContaining([
        {
          subcategoryId: superId,
          category: 'Comida',
          subcategory: 'Supermercado',
        },
        {
          subcategoryId: sueldoId,
          category: 'Ingresos',
          subcategory: 'Sueldo',
        },
      ]),
    );
    const offered = lastInput.options.map((o) => o.subcategoryId);
    expect(offered).not.toContain(otherWalletSubId);
  });

  it('si el modelo elige una subcategoría ajena, se descarta', async () => {
    respond({ subcategoryId: otherWalletSubId });
    const res = await draft('algo').expect(201);
    expect(res.body.subcategoryId).toBeNull();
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
