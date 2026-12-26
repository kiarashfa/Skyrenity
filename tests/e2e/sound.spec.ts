import { expect, test } from '@playwright/test';

test('the sound test page plays, and keeps changes for this browser', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  // Lets the test look at what goes to the speakers.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (...a: unknown[]) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) {
      if (this instanceof AnalyserNode) Object.assign(window, { heard: this });
      return connect.apply(this, a);
    } as typeof AudioNode.prototype.connect;
  });
  const loudest = () =>
    page.evaluate(() => {
      const { heard } = window as unknown as { heard?: AnalyserNode };
      if (!heard) return 0;
      const x = new Float32Array(heard.fftSize);
      heard.getFloatTimeDomainData(x);
      return Math.max(...x.map(Math.abs));
    });
  await page.goto('./sound/');
  await expect(async () => {
    await page.getByRole('button', { name: 'Climb' }).click();
    await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect.poll(loudest).toBeGreaterThan(0.05);
  await page.getByRole('slider', { name: 'Hiss' }).fill('0.5');
  await page.reload();
  await expect(page.getByRole('slider', { name: 'Hiss' })).toHaveValue('0.5');
  await page.getByRole('button', { name: 'Undo all changes' }).click();
  await page.reload();
  await expect(page.getByRole('slider', { name: 'Hiss' })).toHaveValue('1');
  expect(problems).toEqual([]);
});
