import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const ready = async (page: Page) => {
  await page.goto('./fly/');
  await expect(page.locator('.ui').first()).not.toHaveAttribute('inert');
};
/** A flight cannot begin here: the files of the region are not part of the site. */
const withoutData = (page: Page) => page.route('**/index.json', (r) => r.fulfill({ status: 404 }));

test('the flying page waits for the player and asks no other host', async ({ page, baseURL }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await ready(page);
  await expect(page.getByRole('heading', { name: 'Where from?' })).toBeVisible();
  await page.getByRole('button', { name: /^Half Moon Bay/ }).click();
  await expect(page.locator('.sum')).toContainText('Runway 30, 5,000 ft');
  await expect(button(page, 'Fly')).toBeEnabled();
  const origin = new URL(baseURL!).origin;
  expect(requests.filter((u) => u.startsWith('http') && !u.startsWith(origin))).toEqual([]);
  expect(requests.filter((u) => u.includes('.tile') || u.includes('simulator'))).toEqual([]);
});

test('nothing can be chosen before the page can answer', async ({ page }) => {
  let go = () => {};
  const wait = new Promise<void>((ok) => (go = ok));
  await page.route('**/*.js', async (r) => {
    await wait;
    await r.continue();
  });
  await page.goto('./fly/', { waitUntil: 'commit' });
  await expect(page.locator('.ui').first()).toHaveAttribute('inert');
  go();
  await expect(page.locator('.ui').first()).not.toHaveAttribute('inert');
});

test('a flight is planned by typing, and kept for the next visit', async ({ page }) => {
  await ready(page);
  const find = page.getByRole('textbox', { name: 'Find a place' });
  await find.fill('sql');
  await find.press('Enter');
  await expect(page.getByRole('group', { name: 'Runway' }).getByRole('button')).toHaveCount(2);
  await button(page, 'To').click();
  await find.fill('napa');
  await find.press('Enter');
  await button(page, 'Sunset').click();
  await expect(page.locator('.sum')).toContainText('San Carlos to Napa');
  await expect(page.locator('.sum')).toContainText('nautical miles, about');
  await page.reload();
  await expect(page.locator('.sum')).toContainText('San Carlos to Napa');
  await expect(button(page, 'Sunset')).toHaveAttribute('aria-pressed', 'true');
});

test('a shared link opens the same flight, and leaves the own plan alone', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: /^San Carlos/ }).click();
  await button(page, 'Night').click();
  await button(page, 'Share').click();
  const link = await page.getByRole('textbox', { name: 'Link' }).inputValue();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /^Golden Gate/ }).click();
  await button(page, 'Noon').click();
  const other = await page.context().newPage();
  await other.goto(link);
  await expect(other.locator('.shared')).toContainText('Shared with you');
  await expect(other.locator('.sum')).toContainText('San Carlos');
  await expect(button(other, 'Night')).toHaveAttribute('aria-pressed', 'true');
  expect(new URL(other.url()).hash).toBe('');
  const found = await new AxeBuilder({ page: other }).analyze();
  expect(found.violations.map((v) => v.id)).toEqual([]);
  await button(other, 'Your own plan').click();
  await expect(other.locator('.shared')).toHaveCount(0);
  await expect(other.locator('.sum')).toContainText('Golden Gate');
  await expect(button(other, 'Noon')).toHaveAttribute('aria-pressed', 'true');
});

test('the school shows its lessons and keeps the own plan', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Settings' })).toBeEnabled();
  const school = page.getByRole('link', { name: 'Flight School' });
  await school.hover();
  await expect(page.locator('.text')).toHaveText('Lesson 1 of 21: look around');
  await page.goto('./school/');
  await expect(page.locator('.ui').first()).not.toHaveAttribute('inert');
  await expect(page.locator('.sum')).toContainText('Lesson 1: Look around');
  await expect(page.locator('.sum')).toContainText('0 of 21 passed');
  const names = new Set<string>();
  for (const part of await page.locator('.rail button[aria-pressed]').all()) {
    await part.click();
    for (const l of await page.locator('.drawer .item b').allInnerTexts()) names.add(l);
  }
  expect(names.size).toBe(21);
  await button(page, 'Airfield').click();
  await page.getByRole('button', { name: /First landing/ }).click();
  await expect(page.locator('.about')).toContainText('Half Moon Bay');
  await expect(page.locator('.about')).toContainText('Touch down on the runway');
  const found = await new AxeBuilder({ page }).analyze();
  expect(found.violations.map((v) => v.id)).toEqual([]);
  // A lesson that ends on a runway shows its drawing first.
  await page.getByRole('button', { name: /Touchdown/ }).click();
  await button(page, 'Start').click();
  const drawing = page.getByRole('dialog', { name: /Touchdown/ });
  await expect(drawing.getByRole('listitem')).toHaveCount(4);
  await expect(button(page, 'Next')).toBeFocused();
  const drawn = await new AxeBuilder({ page }).analyze();
  expect(drawn.violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(drawing).toContainText('The flare');
  await expect(drawing.getByRole('button', { name: 'Fly' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawing).toHaveCount(0);
  await ready(page);
  await expect(page.locator('.sum')).toContainText('Golden Gate');
});

test('a house at the head of the rail leads home from every menu', async ({ page }) => {
  for (const menu of ['fly', 'school', 'challenges', 'logbook']) {
    await page.goto(`./${menu}/`);
    await expect(page.locator('.ui').first()).not.toHaveAttribute('inert');
    await button(page, 'Home').click();
    await expect(page.getByRole('link', { name: 'Free flight' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/Skyrenity/');
  }
  // By keyboard too.
  await page.getByRole('link', { name: 'Free flight' }).click();
  await button(page, 'From').focus();
  await page.keyboard.press('ArrowUp');
  await expect(button(page, 'Home')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'Free flight' })).toBeFocused();
});

test('the engine can be off on the ground only', async ({ page }) => {
  await ready(page);
  const engine = page.getByRole('combobox', { name: 'Engine' });
  await expect(engine).toHaveCount(0);
  await page.getByRole('button', { name: /^San Carlos/ }).click();
  await engine.selectOption('Off');
  await page.getByRole('button', { name: /^Golden Gate/ }).click();
  await expect(engine).toHaveCount(0);
  await page.getByRole('button', { name: /^San Carlos/ }).click();
  await expect(engine).toHaveValue('1');
});

test('the challenges show today, this week and twelve more', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Settings' })).toBeEnabled();
  await page.getByRole('link', { name: 'Challenges' }).hover();
  await expect(page.locator('.text')).toContainText('Today: ');
  await page.goto('./challenges/');
  await expect(page.locator('.ui').first()).not.toHaveAttribute('inert');
  await expect(page.locator('.drawer .item')).toHaveCount(2);
  await expect(page.locator('.about')).toContainText('a new one');
  await expect(page.locator('.sum')).toContainText('One try counts');
  await expect(button(page, 'Practice first')).toBeVisible();
  const names = new Set<string>();
  for (const part of (await page.locator('.rail button[aria-pressed]').all()).slice(1)) {
    await part.click();
    for (const c of await page.locator('.drawer .item b').allInnerTexts()) names.add(c);
  }
  expect(names.size).toBe(12);
  await button(page, 'Landing').click();
  await page.getByRole('button', { name: /On the spot/ }).click();
  await expect(page.locator('.sum')).toContainText('Not flown yet');
  await expect(page.getByRole('img', { name: /Gold from 92/ })).toBeVisible();
  const found = await new AxeBuilder({ page }).analyze();
  expect(found.violations.map((v) => v.id)).toEqual([]);
  // The own plan is still the one from before.
  await ready(page);
  await expect(page.locator('.sum')).toContainText('Golden Gate');
});

test('the logbook begins empty, takes in a file and shows what is in it', async ({ page }) => {
  await page.goto('./logbook/');
  await expect(page.locator('.ui').first()).not.toHaveAttribute('inert');
  await expect(page.locator('.drawer')).toContainText('Nothing here yet');
  await page.goto('./');
  await expect(page.locator('.text')).not.toBeEmpty();
  await button(page, 'Settings').click();
  await button(page, 'Saved data').click();
  const flight = {
    ...{ id: 'one', version: 1, began: 1.79e12, written: 1.79e12, aircraft: 'cessna-177b' },
    ...{ from: 'KHAF', runway: '30', air: false, to: null, hour: 0, sky: 'fair' },
    ...{ help: 'Real', seconds: 900, aloft: 800, night: 0, meters: 30_000, highest: 800 },
    ...{ fastest: 60, fuel: 9, landings: [], end: 'left', lesson: 'look' },
  };
  const file = { format: 'skyrenity-save', version: 1, made: 1, flights: [flight], settings: {} };
  await page.getByLabel('Load a file with saved flights').setInputFiles({
    ...{ name: 'save.json', mimeType: 'application/json' },
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.locator('.aside[role=status]')).toHaveText('1 new flight.');
  const saved = page.waitForEvent('download');
  await button(page, 'Save').click();
  expect((await saved).suggestedFilename()).toMatch(/^skyrenity-save-.*\.json$/);
  await page.goto('./logbook/');
  await expect(page.locator('.about')).toContainText('Look around');
  for (const part of ['Totals', 'Airports', 'Licenses', 'Flights']) {
    await button(page, part).click();
    const found = await new AxeBuilder({ page }).analyze();
    expect(found.violations.map((v) => `${part}, ${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  }
  await button(page, 'Licenses').click();
  await expect(page.locator('.about')).toContainText('1 of 4 lessons');
  await button(page, 'Flights').click();
  await button(page, 'Remove this flight').click();
  await button(page, 'Remove for good').click();
  await expect(page.locator('.drawer')).toContainText('Nothing here yet');
});

test('a route leads over places, at a height that fits', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: /^Half Moon Bay/ }).click();
  await button(page, 'To').click();
  await page.getByRole('button', { name: /^Livermore/ }).click();
  await button(page, 'Route').click();
  const find = page.getByLabel('Find a place to fly over');
  for (const name of ['golden', 'diablo']) {
    await find.fill(name);
    await find.press('Enter');
  }
  const stops = page.locator('.stops li');
  await expect(stops).toHaveCount(4);
  await expect(stops.nth(1)).toContainText('Golden Gate Bridge');
  const height = page.getByRole('slider', { name: 'Height' });
  await expect(height).toHaveValue('5500');
  await expect(button(page, 'Best height')).toBeDisabled();
  await height.fill('1500');
  await expect(page.locator('.profile .words')).toContainText('Too close to the ground');
  await button(page, 'Best height').click();
  await expect(height).toHaveValue('5500');
  await button(page, 'Fly over Mount Diablo earlier').click();
  await expect(stops.nth(1)).toContainText('Mount Diablo');
  await button(page, 'Leave out Mount Diablo').click();
  await expect(stops).toHaveCount(3);
  // The plan is still there after a new start of the page.
  await ready(page);
  await expect(page.locator('.sum')).toContainText('1 place on the way');
});

test('an approach can begin some miles before the runway', async ({ page }) => {
  await ready(page);
  const begin = page.getByRole('combobox', { name: 'Begin' });
  await expect(begin).toHaveCount(0);
  await page.getByRole('button', { name: /^Half Moon Bay/ }).click();
  await begin.selectOption('5 miles before it');
  await expect(page.locator('.sum')).toContainText('5 miles before it');
  await expect(page.getByRole('combobox', { name: 'Engine' })).toHaveCount(0);
  // The other end of the runway keeps the distance, another airport does not.
  await page.locator('.runways button').nth(1).click();
  await expect(page.locator('.sum')).toContainText('5 miles before it');
  await page.reload();
  await expect(page.locator('.sum')).toContainText('5 miles before it');
  await page.getByRole('button', { name: /^San Carlos/ }).click();
  await expect(page.locator('.sum')).not.toContainText('miles before it');
});

test('home leads to the map and back, by address and by keys', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Settings' })).toBeEnabled();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('link', { name: 'Free flight' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('link', { name: 'Flight School' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('link', { name: 'Challenges' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('link', { name: 'Logbook' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Picture' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Free flight' }).click();
  await expect(button(page, 'Fly')).toBeVisible({ timeout: 30_000 });
  expect(page.url()).toMatch(/\/fly\/$/);
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Free flight' })).toBeVisible({ timeout: 30_000 });
});

test.describe('with a poor connection', () => {
  // Otherwise the films come from there, and nothing can be held back.
  test.use({ serviceWorkers: 'block' });

  test('a film that does not arrive holds nobody up', async ({ page }) => {
    // The server takes the question and never answers.
    await page.route('**/home/{rise,fall}.mp4', () => {});
    await page.goto('./');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeEnabled();
    await page.getByRole('link', { name: 'Free flight' }).click();
    await expect(button(page, 'Fly')).toBeVisible({ timeout: 20_000 });
    await page.goBack();
    await expect(page.getByRole('link', { name: 'Free flight' })).toBeVisible({ timeout: 20_000 });
  });
});

test('a browser without WebGL2 gets a calm message', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await ready(page);
  await button(page, 'Fly').click();
  await expect(page.getByRole('alert')).toContainText('WebGL2');
  expect(problems).toEqual([]);
});

test('missing map data is explained', async ({ page }) => {
  await withoutData(page);
  await ready(page);
  await button(page, 'Fly').click();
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
  await page.goto('./');
  await button(page, 'Settings').click();
  await button(page, 'Saved data').click();
  const kept = page.getByRole('group', { name: 'Kept on this computer' });
  await expect(kept).toContainText('San Francisco Bay');
  await expect(kept).toContainText('42 MB');
  await kept.getByRole('button', { name: 'Remove' }).click();
  await expect(kept).toBeHidden();
  const names = await page.evaluate(() => caches.keys());
  expect(names).toContain('something-else');
  expect(names).not.toContain('skyrenity-data/bay');
});

test('kept flights are counted, and removed only after a second question', async ({ page }) => {
  await page.goto('./about/');
  await page.evaluate(async () => {
    const flight = { version: 1, from: 'KSFO', landings: [], began: 1, written: 2 };
    const sums = { seconds: 60, aloft: 50, meters: 1, highest: 1, fastest: 1 };
    await new Promise<void>((ok) => {
      const r = indexedDB.open('skyrenity-save', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('flights', { keyPath: 'id' });
      r.onsuccess = () => {
        const t = r.result.transaction('flights', 'readwrite');
        for (const id of ['a', 'b']) t.objectStore('flights').put({ id, ...flight, ...sums });
        t.oncomplete = () => {
          r.result.close();
          ok();
        };
      };
    });
  });
  await page.goto('./');
  await button(page, 'Settings').click();
  await button(page, 'Saved data').click();
  const flights = page.getByRole('group', { name: 'Your flights' });
  await expect(flights).toContainText('2 flights');
  await flights.getByRole('button', { name: 'Remove' }).click();
  await expect(flights).toContainText('cannot be brought back');
  await flights.getByRole('button', { name: 'Remove for good' }).click();
  await expect(flights).toBeHidden();
  await page.reload();
  await button(page, 'Settings').click();
  await button(page, 'Saved data').click();
  await expect(page.getByRole('heading', { name: 'Saved data' })).toBeVisible();
  await expect(flights).toBeHidden();
});

test('a sky is chosen, changed by hand and kept for the next visit', async ({ page }) => {
  await ready(page);
  await button(page, 'Weather').click();
  await expect(button(page, 'Fair')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Thunderstorm').click();
  await button(page, 'Your own').click();
  // The editor begins with the sky that was picked before.
  const gusts = page.getByRole('slider', { name: 'Wind, Gusts' });
  await expect(gusts).toHaveValue('14');
  await gusts.press('ArrowRight');
  await expect(gusts).toHaveAttribute('aria-valuetext', '+15 kt');
  await page.reload();
  await button(page, 'Weather').click();
  await expect(button(page, 'Your own')).toHaveAttribute('aria-pressed', 'true');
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
  await withoutData(page);
  await ready(page);
  await page.getByRole('button', { name: /^San Francisco/ }).click();
  await button(page, 'Weather').click();
  await button(page, 'Live weather').click();
  expect(asked).toEqual([]);
  await button(page, 'Fly').click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0]!.searchParams.get('latitude')).toBe('37.62');
});

test('settings are chosen and kept', async ({ page }) => {
  await page.goto('./');
  await button(page, 'Settings').click();
  const look = page.getByRole('combobox', { name: 'Look' });
  const blur = page.getByRole('slider', { name: 'Motion blur' });
  await look.selectOption('Cinematic');
  await expect(blur).toHaveValue('0.5');
  await blur.press('ArrowRight');
  await page.getByRole('combobox', { name: 'Black bars' }).selectOption('On');
  // Each look keeps its own changes.
  await look.selectOption('Natural');
  await expect(blur).toHaveValue('0');
  await button(page, 'Co-pilot').click();
  await page.getByRole('button', { name: /^Real/ }).click();
  await expect(page.getByRole('combobox', { name: 'Works the pedals' })).toHaveValue('1');
  await button(page, 'Display').click();
  await page.getByRole('combobox', { name: 'Units' }).selectOption('Metric');
  await page.reload();
  await button(page, 'Settings').click();
  await look.selectOption('Cinematic');
  await expect(blur).toHaveValue('0.55');
  await page.getByRole('button', { name: 'Reset to Cinematic' }).click();
  await expect(blur).toHaveValue('0.5');
  await button(page, 'Co-pilot').click();
  await expect(page.getByRole('button', { name: /^Real/ })).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Display').click();
  await expect(page.getByRole('combobox', { name: 'Units' })).toHaveValue('1');
});

test('the handbook leads from chapter to chapter and can be read by everybody', async ({
  page,
}) => {
  await page.goto('./');
  await page.getByRole('link', { name: 'Handbook' }).click();
  const chapters = page.getByRole('navigation', { name: 'Handbook' }).getByRole('link');
  await expect(chapters).toHaveCount(7);
  for (let k = 0; k < 7; k++) {
    await expect(chapters.nth(k)).toHaveAttribute('aria-current', 'page');
    for (const s of await page.locator('summary').all()) await s.click();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${k}, ${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
    if (k < 6) await page.locator('.next a').click();
  }
});

test('every part of the menus can be read by everybody', async ({ page }) => {
  const check = async (where: string) => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${where}, ${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  };
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ready(page);
  await page.getByRole('button', { name: /^San Carlos/ }).click();
  for (const name of ['From', 'To', 'Route', 'Aircraft', 'Weather', 'Co-pilot']) {
    await button(page, name).click();
    await check(name);
  }
  await page.goto('./');
  await button(page, 'Settings').click();
  for (const name of ['Picture', 'Sound', 'Co-pilot', 'Controls', 'Display', 'Saved data']) {
    await button(page, name).click();
    await check(name);
  }
});
