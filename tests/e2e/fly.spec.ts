import { expect, test } from '@playwright/test';

test('the flying page waits for the player and asks no other host', async ({ page, baseURL }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.goto('./fly/');
  await expect(page.getByRole('heading', { name: 'Choose a flight' })).toBeVisible();
  await page.getByText('Golden Gate', { exact: true }).click();
  await expect(page.getByRole('radio', { name: /^Golden Gate/ })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Start the flight' })).toBeEnabled();
  const origin = new URL(baseURL!).origin;
  expect(requests.filter((u) => u.startsWith('http') && !u.startsWith(origin))).toEqual([]);
  expect(requests.filter((u) => u.includes('.tile') || u.includes('simulator'))).toEqual([]);
});

test('a choice made before the page is ready is kept', async ({ page }) => {
  let go = () => {};
  const wait = new Promise<void>((ok) => (go = ok));
  await page.route('**/*.js', async (r) => {
    await wait;
    await r.continue();
  });
  await page.goto('./fly/', { waitUntil: 'commit' });
  await page.getByText('Golden Gate', { exact: true }).click();
  await page.getByText('Evening', { exact: true }).click();
  await page.getByText('Showers', { exact: true }).click();
  await page.getByText('Mouse', { exact: true }).first().click();
  await page.getByText('Relaxed', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start the flight' })).toBeDisabled();
  go();
  await expect(page.getByRole('button', { name: 'Start the flight' })).toBeEnabled();
  await expect(page.getByRole('radio', { name: /^Golden Gate/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Evening' })).toBeChecked();
  await expect(page.getByRole('radio', { name: /^Showers/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Mouse' })).toBeChecked();
  await expect(page.getByRole('radio', { name: /^Relaxed/ })).toBeChecked();
});

test('the engine can be off on the ground only', async ({ page }) => {
  await page.goto('./fly/');
  await expect(page.getByRole('button', { name: 'Start the flight' })).toBeEnabled();
  const off = page.getByRole('radio', { name: 'Off, start it yourself' });
  await off.check();
  await expect(off).toBeChecked();
  await page.getByText('Golden Gate', { exact: true }).click();
  await expect(off).toHaveCount(0);
  await page.getByText('San Carlos, runway 30', { exact: true }).click();
  await expect(off).toBeChecked();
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

test('stored regions are listed and can be removed', async ({ page }) => {
  await page.goto('./about/');
  await page.evaluate(async () => {
    await (await caches.open('skyrenity-data/bay')).put('/a', new Response('a'));
    await (await caches.open('something-else')).put('/b', new Response('b'));
    await new Promise<void>((ok) => {
      const r = indexedDB.open('skyrenity-data', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('packs', { keyPath: 'name' });
      r.onsuccess = () => {
        const t = r.result.transaction('packs', 'readwrite');
        const row = { name: 'bay', bytes: 42e6, files: 1, used: Date.now(), index: '' };
        t.objectStore('packs').put(row);
        t.oncomplete = () => {
          r.result.close();
          ok();
        };
      };
    });
  });
  await page.goto('./fly/');
  const kept = page.getByRole('group', { name: 'Kept on this computer' });
  await expect(kept).toContainText('San Francisco Bay');
  await expect(kept).toContainText('42 MB');
  await kept.getByRole('button', { name: 'Remove' }).click();
  await expect(kept).toBeHidden();
  const names = await page.evaluate(() => caches.keys());
  expect(names).toContain('something-else');
  expect(names).not.toContain('skyrenity-data/bay');
});

test('a sky is chosen, changed by hand and kept for the next visit', async ({ page }) => {
  await page.goto('./fly/');
  const skies = page.getByRole('group', { name: 'Weather' });
  await expect(skies.getByRole('radio', { name: /^Fair/ })).toBeChecked();
  await skies.getByRole('radio', { name: /^Thunderstorm/ }).check();
  await skies.getByRole('radio', { name: /^Your own/ }).check();
  // The editor begins with the sky that was picked before.
  const gusts = skies.getByRole('slider', { name: 'Wind, Gusts' });
  await expect(gusts).toHaveValue('14');
  await gusts.press('ArrowRight');
  await expect(skies).toContainText('15 kt more');
  await page.reload();
  await expect(skies.getByRole('radio', { name: /^Your own/ })).toBeChecked();
  await expect(gusts).toHaveValue('15');
});

test('only a flight in live weather asks the weather service, and it goes on without it', async ({
  page,
}) => {
  const asked: URL[] = [];
  await page.route('https://api.open-meteo.com/**', (r) => {
    asked.push(new URL(r.request().url()));
    return r.abort();
  });
  await page.route('**/index.json', (r) => r.fulfill({ status: 404 }));
  await page.goto('./fly/');
  await page.getByRole('radio', { name: /^Live weather/ }).check();
  expect(asked).toEqual([]);
  await page.getByRole('button', { name: 'Start the flight' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0]!.searchParams.get('latitude')).toBe('37.61');
});

test('the look of the picture is chosen and kept', async ({ page }) => {
  await page.goto('./fly/');
  await expect(page.getByRole('radio', { name: 'Natural' })).toBeChecked();
  await page.getByRole('radio', { name: 'Cinematic' }).check();
  await page.locator('summary', { hasText: 'Camera effects' }).click();
  const blur = page.getByRole('slider', { name: 'Motion blur' });
  await expect(blur).toHaveValue('0.5');
  await blur.press('ArrowRight');
  await page.getByRole('checkbox', { name: /Black bars/ }).check();
  // Each look keeps its own changes.
  await page.getByRole('radio', { name: 'Natural' }).check();
  await expect(blur).toHaveValue('0');
  await page.reload();
  await page.getByRole('radio', { name: 'Cinematic' }).check();
  await page.locator('summary', { hasText: 'Camera effects' }).click();
  await expect(blur).toHaveValue('0.55');
  await expect(page.getByRole('checkbox', { name: /Black bars/ })).toBeChecked();
  await page.getByRole('button', { name: 'Reset to Cinematic' }).click();
  await expect(blur).toHaveValue('0.5');
});
