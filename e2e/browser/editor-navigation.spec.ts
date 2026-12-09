import { expect } from '@playwright/test';
import { requirement } from '../harness/requirement';
import { openFixtureEditor } from '../harness/browser';

async function playheadInside(page: import('@playwright/test').Page) {
  const playheadBox = (await page.locator('.playhead').boundingBox())!;
  const viewportBox = (await page.locator('.timeline-scroll').boundingBox())!;
  expect(playheadBox.x).toBeGreaterThanOrEqual(viewportBox.x);
  expect(playheadBox.x).toBeLessThan(viewportBox.x + viewportBox.width);
}

requirement(
  'ED2-010 @browser playback follow stays on, pan holds the view, and pause scrub and skip reveal the playhead',
  async ({ page }) => {
    await openFixtureEditor(page);
    await expect(page.getByRole('button', { name: 'Follow playhead' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reveal playhead' })).toHaveCount(0);
    for (let i = 0; i < 8; i++)
      await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    const viewport = page.locator('.timeline-scroll');
    const ruler = page.getByRole('slider', { name: 'Timeline ruler' });
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect
      .poll(async () => Number(await ruler.getAttribute('aria-valuenow')))
      .toBeGreaterThan(200);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect.poll(() => viewport.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    const box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width - 80, box.y + 80);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(box.x + box.width - 180, box.y + 80);
    await page.mouse.up({ button: 'middle' });
    const pannedScroll = await viewport.evaluate((el) => el.scrollLeft);
    const pannedPlayhead = Number(await ruler.getAttribute('aria-valuenow'));
    expect(pannedScroll).toBeGreaterThan(0);
    await expect
      .poll(async () => Number(await ruler.getAttribute('aria-valuenow')))
      .toBeGreaterThan(pannedPlayhead + 100);
    expect(await viewport.evaluate((el) => el.scrollLeft)).toBe(pannedScroll);

    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await playheadInside(page);
    const revealedScroll = await viewport.evaluate((el) => el.scrollLeft);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => viewport.evaluate((el) => el.scrollLeft)).not.toBe(revealedScroll);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await playheadInside(page);

    const pausedBox = (await viewport.boundingBox())!;
    await page.mouse.move(pausedBox.x + pausedBox.width - 40, pausedBox.y + 80);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(pausedBox.x + 40, pausedBox.y + 80);
    await page.mouse.up({ button: 'middle' });
    await page.getByRole('button', { name: 'Skip forward 5 seconds', exact: true }).click();
    await playheadInside(page);

    const rulerBox = (await ruler.boundingBox())!;
    await page.mouse.click(rulerBox.x + rulerBox.width * 0.25, rulerBox.y + rulerBox.height / 2);
    await playheadInside(page);
  }
);

requirement(
  'ED2-010 @browser middle-button pan and Shift-wheel preserve timeline alignment',
  async ({ page }) => {
    await openFixtureEditor(page, { layout: 'LAYOUT_5_0' });
    for (let i = 0; i < 8; i++)
      await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    const viewport = page.locator('.timeline-scroll');
    const axis = page.getByRole('slider', { name: 'Timeline ruler' });
    const headers = page.locator('.lane-header');
    const headerXs = await headers.evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().x)
    );
    const axisBefore = (await axis.boundingBox())!.x;
    const box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 80);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(box.x + box.width / 2 - 160, box.y + 80);
    await page.mouse.up({ button: 'middle' });
    await expect.poll(() => viewport.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    const scroll = await viewport.evaluate((el) => el.scrollLeft);
    expect(Math.abs((await axis.boundingBox())!.x - (axisBefore - scroll))).toBeLessThanOrEqual(1);
    expect(
      await headers.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().x))
    ).toEqual(headerXs);

    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, 120);
    await page.keyboard.up('Shift');
    await expect.poll(() => viewport.evaluate((el) => el.scrollLeft)).toBeGreaterThan(scroll);
    const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });
    await zoomOut.focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Zoom in', exact: true })).toBeFocused();
    await page.mouse.move(box.x + box.width / 2, box.y + 80);
    await page.mouse.down({ button: 'middle' });
    await page.keyboard.press('Escape');
    const stoppedAt = await viewport.evaluate((el) => el.scrollLeft);
    await page.mouse.move(box.x + box.width / 2 - 100, box.y + 80);
    expect(await viewport.evaluate((el) => el.scrollLeft)).toBe(stoppedAt);
    await page.mouse.up({ button: 'middle' });

    await page.mouse.move(box.x + box.width / 2, box.y + 80);
    await page.mouse.down({ button: 'middle' });
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    const blurredAt = await viewport.evaluate((el) => el.scrollLeft);
    await page.mouse.move(box.x + box.width / 2 - 100, box.y + 80);
    expect(await viewport.evaluate((el) => el.scrollLeft)).toBe(blurredAt);
    await page.mouse.up({ button: 'middle' });
  }
);

requirement(
  'ED2-010 @browser zoom and fit stay reachable at 390px with pinned lane alignment',
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFixtureEditor(page, { layout: 'LAYOUT_5_0' });
    for (let i = 0; i < 8; i++)
      await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    const controls = [
      page.getByRole('button', { name: 'Zoom out', exact: true }),
      page.getByRole('button', { name: 'Zoom in', exact: true }),
      page.getByRole('button', { name: 'Fit movie', exact: true }),
      page.getByRole('button', { name: 'Fit selection', exact: true }),
      page.getByRole('button', { name: 'Frame detail', exact: true }),
    ];
    for (const control of controls) {
      await expect(control).toBeVisible();
      const bounds = (await control.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    }
    await expect(page.getByRole('button', { name: 'Follow playhead' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reveal playhead' })).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    const viewport = page.locator('.timeline-scroll');
    const headers = page.locator('.lane-header');
    const before = await headers.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().x)
    );
    const rail = (await page.locator('.zoom-rail').boundingBox())!;
    const header = (await headers.first().boundingBox())!;
    expect(Math.abs(rail.width - header.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(rail.x - header.x)).toBeLessThanOrEqual(1);
    await viewport.evaluate((node) => (node.scrollLeft = 200));
    await expect.poll(() => viewport.evaluate((node) => node.scrollLeft)).toBe(200);
    const after = await headers.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().x)
    );
    expect(after.every((x, index) => Math.abs(x - before[index]) <= 1)).toBe(true);
    const railAfter = (await page.locator('.zoom-rail').boundingBox())!;
    expect(Math.abs(railAfter.x - rail.x)).toBeLessThanOrEqual(1);
    for (const control of controls) await expect(control).toBeVisible();
  }
);
