// Cloud save in a real browser. Dropbox, the sign-in of Google and its Drive are faked at the network
// (cloud-stub.ts), so no test reaches a real cloud. The buttons only show when the build has the names
// of the app: those in .env, or GOOGLE_CLIENT_ID=test DROPBOX_APP_KEY=test npm run build.
import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { type CloudHandle, dropboxReturnScript, stubCloud } from './cloud-stub.ts';

const FILE = 'skyrenity-save.json';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const stored = (page: Page, key: string) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
const kept = (cloud: CloudHandle) => JSON.parse(cloud.files.get(FILE)?.text ?? '{"flights":[]}');
const names = (cloud: CloudHandle) => kept(cloud).flights.map((f: { id: string }) => f.id);

/** The page with the saved data, once it can answer. */
async function own(page: Page) {
  await page.goto('./user/');
  await expect(page.locator('.ui').first()).not.toHaveAttribute('inert', { timeout: 20_000 });
}

const flight = (id: string, more: object = {}) => ({
  ...{ id, version: 1, began: 1.79e12, written: 1.79e12, aircraft: 'cessna-177b' },
  ...{ from: 'KHAF', runway: '30', air: false, to: null, hour: 0, sky: 'fair' },
  ...{ help: 'Real', seconds: 900, aloft: 800, night: 0, meters: 30_000, highest: 800 },
  ...{ fastest: 60, fuel: 9, landings: [], end: 'left' },
  ...more,
});
/** Brings flights into this browser the way a player would: from a file. */
async function withFlights(page: Page, ...flights: object[]) {
  await own(page);
  const save = { format: 'skyrenity-save', version: 1, made: 1, flights, settings: {} };
  await page.getByLabel('Load a file with saved flights').setInputFiles({
    ...{ name: 'save.json', mimeType: 'application/json' },
    buffer: Buffer.from(JSON.stringify(save)),
  });
  await expect(page.locator('.aside[role=status]')).toContainText('new flight');
}
async function backFromDropbox(page: Page) {
  await page.evaluate(...dropboxReturnScript({ pkceKey: 'skyrenity-dropbox-pkce' }));
  await page.goto('./user/?code=code-1&state=state-1');
  await expect(page.getByText('Saved just now')).toBeVisible();
}
/** These pages work without the map, and loading it takes the most time. */
const withoutMap = (page: Page) => page.route('**/map/bay/**', (r) => r.abort());
/** Another computer with the same account. */
async function second(browser: Browser, share: CloudHandle) {
  const page = await (await browser.newContext()).newPage();
  await withoutMap(page);
  await stubCloud(page, { share });
  return page;
}
const lines = async (page: Page) => {
  await page.goto('./logbook/');
  await expect(page.locator('.ui').first()).not.toHaveAttribute('inert');
  return page.locator('.drawer .rows .item');
};

test.beforeEach(async ({ page }) => {
  await withoutMap(page);
  await own(page);
  await expect(page.getByText('All you have made, in one file')).toBeVisible();
  const offered = await button(page, 'Connect Dropbox').count();
  test.skip(!offered, 'This build has no names for Google and Dropbox');
});

test('asks no cloud for anything until somebody connects one', async ({ page }) => {
  const others: string[] = [];
  page.on('request', (r) => {
    if (/google|dropbox/.test(new URL(r.url()).host)) others.push(r.url());
  });
  await withFlights(page, flight('one'));
  await button(page, 'Connect Google Drive').hover();
  await page.goto('./logbook/');
  await expect(page.locator('.drawer')).toContainText('From Half Moon Bay');
  expect(others).toEqual([]);
  expect(await stored(page, 'skyrenity-cloud')).toBeNull();
});

test('Dropbox gets the registered address, and on the way back the save', async ({ page }) => {
  const cloud = await stubCloud(page);
  await withFlights(page, flight('one'), flight('two'));
  await button(page, 'Connect Dropbox').click();
  await page.waitForURL(/www\.dropbox\.com\/oauth2\/authorize/);
  const asked = new URL(page.url()).searchParams;
  // At its real place this is exactly https://kiarashfa.github.io/Skyrenity/user/.
  expect(new URL(asked.get('redirect_uri')!).pathname).toBe('/Skyrenity/user/');
  await page.goto('./user/');
  await backFromDropbox(page);
  await expect(page).toHaveURL(/\/Skyrenity\/user\/$/);
  expect(cloud.tokenBodies[0]).toContain('code_verifier=verifier-1');
  expect(names(cloud)).toEqual(['one', 'two']);
  await expect(page.locator('.drawer')).toContainText('sam@example.com');
  const found = await new AxeBuilder({ page }).analyze();
  expect(found.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  // Away from the address of Dropbox, back to the first page.
  await button(page, 'Done').click();
  await expect(page).toHaveURL(/\/Skyrenity\/$/);
});

test('two computers keep all flights of both, and what one removes is gone on both', async ({
  page,
  browser,
}) => {
  const cloud = await stubCloud(page);
  await withFlights(page, flight('one'), flight('both'));
  await backFromDropbox(page);
  const other = await second(browser, cloud);
  await withFlights(other, flight('two'), flight('both', { written: 1.8e12, seconds: 901 }));
  await backFromDropbox(other);
  await expect(other.locator('.drawer')).toContainText('1 new flight');
  expect(names(cloud)).toEqual(['both', 'one', 'two']);
  // Of the flight that both have the line written later stays.
  expect(kept(cloud).flights[0].seconds).toBe(901);
  await expect(await lines(other)).toHaveCount(3);
  // The first one learns of it with its next save, and removes a flight.
  await own(page);
  await button(page, 'Save now').click();
  await expect(page.locator('.drawer')).toContainText('1 new flight');
  await expect(await lines(page)).toHaveCount(3);
  await button(page, 'Remove this flight').click();
  await button(page, 'Remove for good').click();
  await expect(page.locator('.drawer .rows .item')).toHaveCount(2);
  await own(page);
  await button(page, 'Save now').click();
  await expect(page.getByText('Saved just now')).toBeVisible();
  await own(other);
  await button(other, 'Save now').click();
  await expect(other.getByText('Saved just now')).toBeVisible();
  await expect(await lines(other)).toHaveCount(2);
  expect(kept(cloud).flights.filter((f: object) => 'removed' in f)).toHaveLength(1);
});

test('settings go along, and the ways of challenges stay at home', async ({ page, browser }) => {
  const cloud = await stubCloud(page);
  const challenge = { id: 'spot', level: 'real', points: 80, run: 'x'.repeat(500) };
  await withFlights(page, flight('one', { challenge }));
  await button(page, 'Display').click();
  await page.getByRole('combobox', { name: 'Units' }).selectOption('Metric');
  await backFromDropbox(page);
  expect(kept(cloud).flights[0].challenge).toEqual({ id: 'spot', level: 'real', points: 80 });
  // The copy without the way does not take it away here.
  await button(page, 'Save now').click();
  await expect(page.getByText('Saved just now')).toBeVisible();
  const uploads = cloud.uploads.length;
  await button(page, 'Save now').click();
  await expect(page.getByText('Saved just now')).toBeVisible();
  // Nothing new, nothing written.
  expect(cloud.uploads).toHaveLength(uploads);
  const other = await second(browser, cloud);
  await own(other);
  await backFromDropbox(other);
  await expect(other.locator('.drawer')).toContainText('1 new flight and newer settings');
  await button(other, 'Display').click();
  await expect(other.getByRole('combobox', { name: 'Units' })).toHaveValue('1');
});

test('saves by itself after a change', async ({ page }) => {
  const cloud = await stubCloud(page);
  await withFlights(page, flight('one'));
  await backFromDropbox(page);
  await page.goto('./');
  await button(page, 'Settings').click();
  await button(page, 'Display').click();
  await page.getByRole('combobox', { name: 'Units' }).selectOption('Metric');
  await expect
    .poll(() => kept(cloud).settings.interface?.value.units, { timeout: 12_000 })
    .toBe('metric');
});

test('Google saves for an hour and then waits for a click', async ({ page }) => {
  const cloud = await stubCloud(page);
  await withFlights(page, flight('one'));
  await button(page, 'Connect Google Drive').click();
  await expect(page.getByText('Saved just now')).toBeVisible();
  expect(names(cloud)).toEqual(['one']);
  // The hour is over, and there is something new.
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('skyrenity-cloud')!);
    s.token.expires = 1;
    localStorage.setItem('skyrenity-cloud', JSON.stringify(s));
  });
  await withFlights(page, flight('two'));
  await expect(page.locator('.drawer')).toContainText('New things wait for a click');
  await page.goto('./');
  await expect(button(page, 'Settings')).toBeEnabled();
  await button(page, 'Settings').hover();
  await expect(page.locator('.text')).toContainText('Your cloud save waits for a click');
  await button(page, 'Settings').click();
  await button(page, 'Saved data').click();
  await button(page, 'Save now').click();
  await expect(page.getByText('Saved just now')).toBeVisible();
  expect(names(cloud)).toEqual(['one', 'two']);
  await button(page, 'Disconnect').click();
  await expect(page.locator('.drawer')).toContainText('stays there until you delete it');
  await expect(button(page, 'Connect Dropbox')).toBeVisible();
  expect(names(cloud)).toEqual(['one', 'two']);
});

test('says what went wrong, and never writes over a save it cannot read', async ({ page }) => {
  const cloud = await stubCloud(page);
  await page.goto('./user/?error=access_denied&state=state-1');
  await expect(page.locator('.drawer')).toContainText('Dropbox access was not allowed');
  const newer = JSON.stringify({ format: 'skyrenity-save', version: 9, flights: [] });
  cloud.put(FILE, newer);
  await withFlights(page, flight('one'));
  await page.evaluate(...dropboxReturnScript({ pkceKey: 'skyrenity-dropbox-pkce' }));
  await page.goto('./user/?code=code-1&state=state-1');
  await expect(page.locator('.drawer')).toContainText('newer version of Skyrenity');
  expect(cloud.uploads).toEqual([]);
  cloud.put(FILE, 'nonsense');
  await button(page, 'Save now').click();
  await expect(page.locator('.drawer')).toContainText('is damaged');
  cloud.offline = true;
  await button(page, 'Save now').click();
  await expect(page.locator('.drawer')).toContainText('No connection to Dropbox');
  expect(cloud.uploads).toEqual([]);
});
