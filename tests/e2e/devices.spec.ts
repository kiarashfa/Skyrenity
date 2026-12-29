import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('a joystick can be set up, is remembered, and moves to a file and back', async ({ page }) => {
  await page.addInitScript(() => {
    const stick = {
      id: 'Test stick (Vendor: 1234 Product: 5678)',
      mapping: '',
      connected: true,
      axes: [0, 0.02, 0],
      buttons: Array.from({ length: 8 }, () => ({ pressed: false, value: 0 })),
    };
    Object.assign(window, { stick });
    navigator.getGamepads = () => [stick as unknown as Gamepad];
  });
  const move = (axis: number, path: number[]) =>
    page.evaluate(
      async ([k, goals]) => {
        const { stick } = window as unknown as { stick: { axes: number[] } };
        for (const goal of goals) {
          stick.axes[k] = goal;
          await new Promise((r) => setTimeout(r, 60));
        }
      },
      [axis, path] as const,
    );
  const press = (down: boolean) =>
    page.evaluate((on) => {
      const { stick } = window as unknown as {
        stick: { buttons: { pressed: boolean; value: number }[] };
      };
      stick.buttons[5] = { pressed: on, value: on ? 1 : 0 };
    }, down);

  const panel = page.getByText('Joystick, yoke, throttle and pedals');
  const open = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Controls', exact: true }).click();
    await panel.click();
  };
  await page.goto('./');
  await open();
  await expect(page.getByText('Connected: Test stick.')).toBeVisible();
  await page.getByRole('button', { name: 'Set Bank' }).click();
  const done = page.locator('details').getByRole('button', { name: 'Done' });
  await expect(done).toBeDisabled();
  await move(1, [0.5, 1, 0, -1, 0.02]);
  await expect(done).toBeEnabled();
  await done.click();
  await expect(page.getByText('Test stick, axis 2')).toBeVisible();
  // The next question right after an answer, and a device that appears meanwhile, change nothing.
  await page.evaluate(() => {
    const button = (name: string) => document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
    button('Remove Bank').click();
    button('Set Nose').click();
    const { stick } = window as unknown as { stick: object };
    const late = { ...stick, id: 'Late pedals', axes: [0], buttons: [] };
    navigator.getGamepads = () => [stick, late] as unknown as Gamepad[];
  });
  await expect(page.getByText('Connected: Test stick, Late pedals.')).toBeVisible();
  await expect(done).toBeVisible();
  await move(1, [0.5, 1, 0, -1, 0.02]);
  await done.click();
  await expect(page.getByText('Test stick, axis 2')).toBeVisible();
  await page.getByRole('button', { name: 'Set Flaps down' }).click();
  await expect(page.getByText('Press the button or the hat now')).toBeVisible();
  await press(true);
  await expect(page.getByText('Test stick, button 6')).toBeVisible();
  await press(false);

  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);

  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save to a file' }).click(),
  ]);
  const saved = await file.path();

  await page.reload();
  await open();
  await expect(page.getByText('Test stick, axis 2')).toBeVisible();
  await page.getByRole('button', { name: 'Remove all' }).click();
  await expect(page.getByText('Test stick, axis 2')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('skyrenity-controls'))).toBeNull();

  const load = page.getByLabel('Load from a file');
  await load.setInputFiles({
    name: 'other.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"version":1}'),
  });
  await expect(page.getByText('This file holds no controls.')).toBeVisible();
  await load.setInputFiles(saved);
  await expect(page.getByText('Controls loaded.')).toBeVisible();
  await expect(page.getByText('Test stick, button 6')).toBeVisible();
});
