import { expect, test } from '@playwright/test';
import { openFixtureEditor } from '../harness/browser';

test('ED2-012 @browser keyframe navigation always searches every lane', async ({ page }) => {
  const backend = await openFixtureEditor(page);
  const ruler = page.getByRole('slider', { name: 'Timeline ruler' });
  await expect(page.getByRole('button', { name: 'All lanes' })).toHaveCount(0);
  await ruler.focus();
  await page.keyboard.press('Home');
  await expect(ruler).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByRole('button', { name: 'Previous keyframe' })).toBeDisabled();
  for (const expected of ['1000', '2000', '6000', '8000']) {
    await page.keyboard.press('PageDown');
    await expect(ruler).toHaveAttribute('aria-valuenow', expected);
  }
  await expect(page.getByRole('button', { name: 'Next keyframe' })).toBeDisabled();
  await page.getByRole('button', { name: 'Previous keyframe' }).click();
  await expect(ruler).toHaveAttribute('aria-valuenow', '6000');
  await page.keyboard.press('PageUp');
  await expect(ruler).toHaveAttribute('aria-valuenow', '2000');
  expect(backend.writes).toHaveLength(0);
});

test('ED2-012 @browser transport controls are ordered around play, centered, and reachable at narrow widths', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFixtureEditor(page);
  const labels = [
    'Skip back 5 seconds',
    'Previous chapter',
    'Previous scene',
    'Previous keyframe',
    'Previous frame',
    'Play',
    'Next frame',
    'Next keyframe',
    'Next scene',
    'Next chapter',
    'Skip forward 5 seconds',
  ];
  await expect(page.getByLabel('Go to time')).toHaveCount(0);
  for (const width of [390, 1024, 1280]) {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 844 });
    for (const label of labels) {
      const control = page.locator('.transport').getByRole('button', { name: label, exact: true });
      await expect(control).toBeVisible();
      await expect(control).not.toHaveText(/\S/);
      const bounds = (await control.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  }
  // Wide layout: one row in the requested order, play centered, time centered underneath.
  await page.setViewportSize({ width: 1600, height: 900 });
  const boxes = [];
  for (const label of labels) {
    boxes.push(
      (await page
        .locator('.transport')
        .getByRole('button', { name: label, exact: true })
        .boundingBox())!
    );
  }
  const xs = boxes.map((box) => box.x);
  expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  const centers = boxes.map((box) => box.x + box.width / 2);
  const play = centers[5];
  expect(Math.abs(play - (centers[0] + centers[10]) / 2)).toBeLessThanOrEqual(2);
  const time = (await page.locator('.transport time').boundingBox())!;
  expect(Math.abs(time.x + time.width / 2 - play)).toBeLessThanOrEqual(2);
  expect(time.y).toBeGreaterThan(boxes[5].y + boxes[5].height - 1);
});
