import { APIRequestContext, expect, test } from '@playwright/test';
import { API_URL } from '../playwright.config';
import { E2EUser, createUser, openDashboardAs } from './helpers';

/**
 * TARJETA DEL MES EN EL HOME (Paso 94)
 *
 * Arriba la carita y los tres números del mes (Ingresos, Gastos y lo que
 * queda); abajo el mensaje. El reloj del navegador se fija en noviembre 2026
 * para que el mes del Home sea el de los movimientos.
 */
const TODAY = new Date('2026-11-12T12:00:00-03:00');

async function seedMonth(
  request: APIRequestContext,
  user: E2EUser,
  income: number,
  expense: number,
): Promise<void> {
  const headers = { Authorization: `Bearer ${user.token}` };
  const walletId = user.personalWalletId;
  const category = await request.post(`${API_URL}/categories`, {
    headers,
    data: { name: 'General', walletId },
  });
  const sub = await request.post(`${API_URL}/subcategories`, {
    headers,
    data: { name: 'Varios', categoryId: (await category.json()).id },
  });
  const subcategoryId = (await sub.json()).id;
  for (const [type, amount] of [
    ['INCOME', income],
    ['EXPENSE', expense],
  ] as const) {
    const res = await request.post(`${API_URL}/transactions`, {
      headers,
      data: { amount, type, date: '2026-11-05', description: type, walletId, subcategoryId },
    });
    expect(res.status()).toBe(201);
  }
}

test.describe('Home — tarjeta del mes', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(TODAY);
  });

  test('"Te quedan" es el número protagonista, con el diario y las calugas de Ingresos y Gastos', async ({
    page,
    request,
  }) => {
    const user = await createUser(request, 'Marco');
    await seedMonth(request, user, 2_000_000, 1_500_000);
    await openDashboardAs(page, user);

    const card = page.getByTestId('month-card');
    await expect(card.getByTestId('month-left')).toHaveText('$500.000');
    await expect(card).toContainText('Te quedan');
    await expect(card).toContainText('75%');
    // 12 de noviembre: quedan 19 días (12 al 30). $500.000 / 19 = $26.315,79,
    // redondeado hacia abajo: "puedes gastar" nunca debe pasarse.
    await expect(card).toContainText('Puedes gastar ~$26.315 al día hasta fin de mes');
    await expect(card.getByRole('progressbar', { name: 'Gastado del mes' })).toHaveAttribute(
      'aria-valuenow',
      '75',
    );

    // Las calugas llevan a las transacciones del mes.
    const expense = card.getByRole('link', { name: /Gastos/ });
    await expect(expense).toContainText('$1.500.000');
    await expect(card.getByRole('link', { name: /Ingresos/ })).toContainText('$2.000.000');
    await expense.click();
    await expect(page).toHaveURL(/\/dashboard\/transactions/);
  });

  test('el resumen de abajo es solo el histórico; los últimos movimientos van antes del presupuesto', async ({
    page,
    request,
  }) => {
    const user = await createUser(request, 'Marco');
    await openDashboardAs(page, user);

    // Orden: tarjeta del mes → últimos movimientos → presupuesto.
    const month = await page.getByTestId('month-card').boundingBox();
    const recent = await page
      .getByRole('heading', { name: 'Últimos movimientos' })
      .boundingBox();
    const budget = await page.getByText('Aún no armas el presupuesto').boundingBox();
    expect(recent!.y).toBeGreaterThan(month!.y);
    expect(recent!.y).toBeLessThan(budget!.y);

    await expect(page.getByRole('heading', { name: 'Histórico' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Del mes' })).toHaveCount(0);
  });

  test('si los gastos superan los ingresos, dice cuánto te pasaste y no ofrece diario', async ({
    page,
    request,
  }) => {
    const user = await createUser(request, 'Marco');
    await seedMonth(request, user, 1_000_000, 1_200_000);
    await openDashboardAs(page, user);

    const card = page.getByTestId('month-card');
    await expect(card).toContainText('Te pasaste por');
    await expect(card.getByTestId('month-left')).toHaveText('$200.000');
    await expect(card).not.toContainText('al día');
  });

  test('en un mes pasado dice "Te quedó" y no ofrece diario', async ({ page, request }) => {
    const user = await createUser(request, 'Marco');
    await seedMonth(request, user, 2_000_000, 1_500_000);
    await page.clock.setFixedTime(new Date('2026-12-03T12:00:00-03:00'));
    await openDashboardAs(page, user);
    await page.getByRole('button', { name: 'Mes anterior' }).first().click();

    const card = page.getByTestId('month-card');
    await expect(card).toContainText('Te quedó');
    await expect(card.getByTestId('month-left')).toHaveText('$500.000');
    await expect(card).not.toContainText('al día');
  });
});
