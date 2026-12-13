import { expect } from '@playwright/test';
import { installBackend, openFixtureEditor, withBrowserResponseGates } from '../harness/browser';
import {
  TWO_HOUR_10K_DOCUMENT,
  DOCUMENT_ONLY_MEDIA,
  trackWithNeighboringKeys,
} from '../fixtures/editor';
import { requirement } from '../harness/requirement';

requirement(
  'ED2-008 @browser adaptive ruler ticks stay bounded, readable and viewport aligned',
  async ({ page }) => {
    const firefox = page.context().browser()?.browserType().name() === 'firefox';
    await withBrowserResponseGates(1, async ([gate]) => {
      await openFixtureEditor(page, {
        track: trackWithNeighboringKeys('LAYOUT_5_0'),
        ...(firefox ? { sceneCutsResponseGate: gate.promise } : {}),
      });
      if (firefox)
        await expect(
          page.getByText('Set up a room to preview on your lights.', { exact: true })
        ).toBeVisible();
      gate.release();
    });
    const ruler = page.getByRole('slider', { name: 'Timeline ruler' });
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.setViewportSize({ width: 1024, height: 768 });
    const scroll = page.locator('.timeline-scroll');
    await scroll.evaluate(
      (element) =>
        new Promise<void>((resolve) => {
          element.addEventListener('scroll', () => resolve(), { once: true });
          element.scrollLeft = 80;
        })
    );

    const labels = page.locator('.tick.major').filter({ hasText: /\S/ });
    const boxes = await labels.evaluateAll((elements) =>
      elements
        .map((element) => {
          const rect = element.getBoundingClientRect();
          const text = element.firstChild?.textContent ?? '';
          const range = document.createRange();
          range.selectNodeContents(element);
          const textRect = range.getBoundingClientRect();
          return { x: textRect.left, right: textRect.right, text, y: rect.y };
        })
        .sort((a, b) => a.x - b.x)
    );
    for (let index = 1; index < boxes.length; index++) {
      expect(boxes[index].x - boxes[index - 1].right).toBeGreaterThanOrEqual(8);
    }
    expect(await page.getByRole('slider', { name: 'Timeline ruler' }).count()).toBe(1);
    expect(await page.locator('.tick').count()).toBeLessThan(1000);
    const rulerBox = (await ruler.boundingBox())!;
    const firstLane = (await page.locator('.lane').first().boundingBox())!;
    const lastLane = (await page.locator('.lane').last().boundingBox())!;
    const line = page.locator('.playhead');
    await ruler.click({ position: { x: rulerBox.width * 0.35, y: 15 } });
    const lineBox = (await line.boundingBox())!;
    expect(Math.abs(lineBox.y - rulerBox.y)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(lineBox.y + lineBox.height - (lastLane.y + lastLane.height))
    ).toBeLessThanOrEqual(1);
    expect(lineBox.x).toBeGreaterThanOrEqual(rulerBox.x - 1);
    expect(lineBox.x).toBeLessThan(rulerBox.x + rulerBox.width + 1);
    expect(firstLane.y).toBeGreaterThan(rulerBox.y);
    if (firefox) {
      await expect(page.locator('.notices .notice p')).toHaveText([
        'Set up a room to preview on your lights.',
        'No scene cuts for this movie.',
      ]);
    }
    await expect(page).toHaveScreenshot('editor-ruler-adaptive.png');
  }
);

requirement('ED2-008 @browser ruler labels follow horizontal panning', async ({ page }) => {
  await openFixtureEditor(page, { track: trackWithNeighboringKeys('LAYOUT_5_0') });
  for (let index = 0; index < 8; index++)
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const scroll = page.getByRole('region', { name: 'Timeline scroll area' });
  const labels = page.locator('.tick.major:not(:empty)');
  const before = await labels.allTextContents();
  await scroll.evaluate((node) => (node.scrollLeft = 400));
  await expect.poll(() => scroll.evaluate((node) => node.scrollLeft)).toBe(400);
  await expect.poll(() => labels.allTextContents()).not.toEqual(before);
});

requirement('ED2-008 @browser an unbuilt proxy is not reported as processed', async ({ page }) => {
  await installBackend(page, {
    media: { ...DOCUMENT_ONLY_MEDIA, proxy: { ...DOCUMENT_ONLY_MEDIA.proxy, state: 'missing' } },
  });
  await page.goto('/?api_key=browser-test#/edit/42/proxy-fixture');
  await expect(page.getByRole('slider', { name: 'Timeline ruler' })).toHaveAttribute(
    'aria-valuetext',
    /proxy not built/
  );
});

requirement(
  'ED2-008 @browser long document renders only viewport ticks and hour-bearing labels',
  async ({ page }) => {
    const firefox = page.context().browser()?.browserType().name() === 'firefox';
    await withBrowserResponseGates(2, async ([roomsGate, mediaInfoGate]) => {
      if (firefox) {
        await installBackend(page, {
          track: TWO_HOUR_10K_DOCUMENT,
          media: DOCUMENT_ONLY_MEDIA,
          roomsResponseGate: roomsGate.promise,
          mediaInfoResponseGate: mediaInfoGate.promise,
        });
        await page.goto('/emby/OpenLightFX/studio/?api_key=browser-test#/edit/42/proxy-fixture');
        await expect(
          page.getByText('No scene cuts for this movie.', { exact: true })
        ).toBeVisible();
        roomsGate.release();
        await expect(
          page.getByText('Set up a room to preview on your lights.', { exact: true })
        ).toBeVisible();
        mediaInfoGate.release();
        await expect(page.getByRole('slider', { name: 'Timeline ruler' })).toBeVisible();
      } else {
        await openFixtureEditor(page, {
          track: TWO_HOUR_10K_DOCUMENT,
          media: DOCUMENT_ONLY_MEDIA,
        });
      }
    });
    const ruler = page.getByRole('slider', { name: 'Timeline ruler' });
    await expect(ruler).toHaveAttribute('aria-valuetext', /proxy unavailable/);
    await ruler.click({ position: { x: (await ruler.boundingBox())!.width * 0.5, y: 15 } });
    await expect
      .poll(() =>
        page
          .locator('.tick.major')
          .filter({ hasText: /\d+:\d{2}:\d{2}/ })
          .count()
      )
      .toBeGreaterThan(0);
    expect(await page.locator('.tick').count()).toBeLessThan(1000);
    await expect(page.locator('.notices .notice p')).toHaveText(
      firefox
        ? [
            'No scene cuts for this movie.',
            'Set up a room to preview on your lights.',
            'This document-only fixture has no playable proxy',
          ]
        : [
            'Set up a room to preview on your lights.',
            'No scene cuts for this movie.',
            'This document-only fixture has no playable proxy',
          ]
    );
    await expect(page).toHaveScreenshot('editor-ruler-long-document.png');
  }
);
