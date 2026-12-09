import { Page, expect, test } from '@playwright/test';
import { createCategory, createUser, openDashboardAs, slowDown } from './helpers';

/**
 * AÑADIR CON IA (Paso 93)
 *
 * El backend de pruebas usa un Claude falso (AI_FAKE_EXTRACTOR=1 en
 * playwright.config.ts): entiende "15 lucas" y reconoce la subcategoría por su
 * nombre. Lo que se prueba es el flujo de la app, no el modelo.
 */
const PHRASE_LABEL = '¿Qué gastaste o recibiste?';

const aiDialog = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'Añadir con IA' });
const formDialog = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'Nueva transacción' });

test.describe('Añadir con IA', () => {
  test('desde el Home: una frase abre el formulario completado; se revisa y se guarda', async ({
    page,
    request,
  }) => {
    const user = await createUser(request, 'Marco');
    await createCategory(request, user, user.personalWalletId, 'Comida', 'Supermercado');
    // Backend lento: mientras "piensa", no se puede enviar otra vez.
    const drafts = await slowDown(
      page,
      (url, method) => method === 'POST' && url.pathname === '/ai/transaction-draft',
      1000,
    );

    await openDashboardAs(page, user);
    // El botón está en el Home, al lado de "Añadir transacción".
    await page.getByRole('button', { name: 'Añadir con IA' }).click();

    const input = aiDialog(page).getByRole('textbox', { name: PHRASE_LABEL });
    await expect(input).toBeFocused();
    await input.fill('gasté 15 lucas en el supermercado');
    await input.press('Enter');
    await expect(aiDialog(page).getByRole('button', { name: 'Pensando…' })).toBeDisabled();
    await input.press('Enter');

    const form = formDialog(page);
    await expect(form).toContainText('Completado con IA: revisa antes de guardar');
    await expect(aiDialog(page)).toHaveCount(0);
    await expect(form.getByLabel('Monto')).toHaveValue('15000');
    await expect(form.getByLabel('Descripción')).toHaveValue('Supermercado');
    await expect(form.getByRole('combobox', { name: 'Categoría', exact: true })).toContainText(
      'Comida',
    );
    await expect(form.getByRole('combobox', { name: 'Subcategoría' })).toContainText(
      'Supermercado',
    );
    expect(drafts.count()).toBe(1);

    // Guardar es el flujo de siempre: la IA solo propuso.
    await form.getByRole('button', { name: 'Guardar' }).click();
    await expect(form).toHaveCount(0);

    // Guardada: la próxima vez la caja parte vacía.
    await page.getByRole('button', { name: 'Añadir con IA' }).click();
    await expect(aiDialog(page).getByRole('textbox', { name: PHRASE_LABEL })).toHaveValue('');
  });

  test('sin subcategoría que calce propone la categoría; cancelar deja la caja vacía', async ({
    page,
    request,
  }) => {
    const user = await createUser(request, 'Marco');
    // Transporte existe, pero no tiene una subcategoría "Pasajes".
    await createCategory(request, user, user.personalWalletId, 'Transporte', 'Bencina');
    await openDashboardAs(page, user);

    await page.getByRole('button', { name: 'Añadir con IA' }).click();
    // Los ejemplos se pueden tocar para ver qué escribir.
    await aiDialog(page).getByRole('button', { name: 'bencina 40 lucas' }).click();
    const input = aiDialog(page).getByRole('textbox', { name: PHRASE_LABEL });
    await expect(input).toHaveValue('bencina 40 lucas');
    await input.fill('pasajes de bus en transporte, 10 lucas');
    await input.press('Enter');

    const form = formDialog(page);
    await expect(form.getByRole('combobox', { name: 'Categoría', exact: true })).toContainText(
      'Transporte',
    );
    // La subcategoría queda para que el usuario la elija.
    await expect(form.getByRole('combobox', { name: 'Subcategoría' })).not.toContainText(
      'Bencina',
    );
    await expect(form.getByLabel('Monto')).toHaveValue('10000');

    await form.getByRole('button', { name: 'Cancelar' }).click();
    await expect(form).toHaveCount(0);

    // Cada vez que se abre, la caja parte vacía.
    await page.getByRole('button', { name: 'Añadir con IA' }).click();
    await expect(aiDialog(page).getByRole('textbox', { name: PHRASE_LABEL })).toHaveValue('');
  });

  test('si el asistente no está disponible, lo dice y no abre el formulario', async ({
    page,
    request,
  }) => {
    const user = await createUser(request, 'Marco');
    await page.route('**/ai/transaction-draft', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 503,
          message: 'El asistente no está disponible en este momento. Puedes anotarla a mano.',
        }),
      }),
    );

    await openDashboardAs(page, user);
    await page.goto('/dashboard/transactions');
    // También está en Transacciones, al lado de "Añadir Transacción".
    await page.getByRole('button', { name: 'Añadir con IA' }).click();
    const input = aiDialog(page).getByRole('textbox', { name: PHRASE_LABEL });
    await input.fill('gasté 15 lucas');
    await input.press('Enter');

    await expect(page.getByText('El asistente no está disponible')).toBeVisible();
    await expect(formDialog(page)).toHaveCount(0);
    // El diálogo sigue abierto con la frase, para reintentar o anotarla a mano.
    await expect(input).toHaveValue('gasté 15 lucas');
  });
});
