import { expect, test } from '@playwright/test';

test('the flying page waits for the player and asks no other host', async ({ page, baseURL }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.goto('./fly/');
  await expect(page.getByRole('heading', { name: 'Choose a flight' })).toBeVisible();
  await page.getByText('Golden Gate').click();
  await expect(page.getByRole('radio', { name: /Golden Gate/ })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Start the flight' })).toBeEnabled();
  const origin = new URL(baseURL!).origin;
  expect(requests.filter((u) => u.startsWith('http') && !u.startsWith(origin))).toEqual([]);
  expect(requests.filter((u) => u.includes('.tile') || u.includes('simulator'))).toEqual([]);
});

test('a browser without WebGL2 gets a calm message', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto('./fly/');
  await page.getByRole('button', { name: 'Start the flight' }).click();
  await expect(page.getByRole('alert')).toContainText('WebGL2');
  expect(problems).toEqual([]);
});

test('missing map data is explained', async ({ page }) => {
  await page.route('**/index.json', (r) => r.fulfill({ status: 404 }));
  await page.goto('./fly/');
  await page.getByRole('button', { name: 'Start the flight' }).click();
  await expect(page.getByRole('alert')).toContainText('could not');
  await expect(page.getByRole('link', { name: 'Back to the start' })).toBeVisible();
});
