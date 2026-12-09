import { expect, test } from '@playwright/test';
import { openFixtureEditor, openTrackSettings } from '../harness/browser';

const livingRoom = {
  id: 'living',
  name: 'Living Room',
  screen: { deviceId: 'tv-living', deviceName: 'Living Room TV', appName: 'Emby Theater' },
  bulbs: [
    { id: 'lamp-left', position: 'left', follows: null },
    { id: 'lamp-right', position: 'right', follows: null },
  ],
  updatedAt: '2020-01-01T00:00:00Z',
  suggestedLayout: 'LAYOUT_5_0',
};

test('editor preview, navigation, time, and the inspector say what they edit', async ({ page }) => {
  await openFixtureEditor(page, { layout: 'LAYOUT_5_0', rooms: [livingRoom] });
  const overlay = page.getByRole('button', { name: 'Color overlay on' });
  await expect(overlay).toHaveAttribute('aria-pressed', 'true');
  await expect(overlay).toHaveAttribute('title', /does not drive real bulbs/i);
  await expect(page.getByText('Preview on', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Preview room')).toBeVisible();
  const lights = page.getByRole('switch', { name: 'Lights', exact: true });
  await expect(lights).toBeEnabled();
  await expect(lights.locator('small')).toHaveText('real bulbs');
  await expect(lights).toHaveAttribute('title', /real bulbs/i);
  await expect(page.getByRole('switch', { name: 'Room screen' })).toHaveAttribute('title', /TV/);
  await expect(page.locator('.transport time')).toHaveText(
    /^\d{2}:\d{2}:\d{2}\.\d{3} \/ \d{2}:\d{2}:\d{2}\.\d{3}$/
  );
  await openTrackSettings(page);
  await expect(page.getByLabel('Minimum cue spacing')).toHaveValue('200');
  await expect(page.getByLabel('Minimum cue spacing').locator('option:checked')).toHaveText(
    '200 ms'
  );
  await expect(page.getByLabel('Track layout').locator('option[value="LAYOUT_5_0"]')).toHaveText(
    '5.0 surround'
  );
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const transport = page.locator('.transport');
  await expect(transport.getByLabel('Go to time')).toBeVisible();
  await expect(transport.getByRole('button', { name: 'Previous keyframe' })).toBeVisible();
  await expect(transport.getByRole('button', { name: 'Skip back 5 seconds' })).toBeVisible();
  await expect(transport.getByRole('button', { name: 'Next scene' })).toBeVisible();
  await expect(page.locator('.timeline-tools').getByLabel('Go to time')).toHaveCount(0);
  await page.getByRole('button', { name: 'Effects', exact: true }).click();
  await expect(page.locator('.effect-hint')).toContainText('Drag it onto a lane');
  await page.getByRole('button', { name: 'Effects', exact: true }).click();
  await expect(page.locator('.effect-hint')).toBeHidden();
  const surround = page.locator('.lane-name', { hasText: 'Surround Left' });
  await expect(surround).toBeVisible();
  expect(await surround.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await expect(page.getByRole('button', { name: /^Solo / })).toHaveCount(0);
  await page.locator('.lane-canvas').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.lane-identity')).toHaveText('Left');
  await expect(page.getByLabel('Keyframe time')).toHaveValue('00:00:01.000');
  await expect(page.getByRole('checkbox', { name: 'Power', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Jump playhead here' })).toBeVisible();
  await page.getByRole('button', { name: 'Jump playhead here' }).click();
  await expect(page.getByRole('slider', { name: 'Timeline ruler' })).toHaveAttribute(
    'aria-valuenow',
    '1000'
  );
  await expect(page.getByRole('button', { name: 'Jump playhead here' })).toHaveCount(0);
  await expect(page.locator('.region[data-region="SPATIAL_LEFT"]')).toHaveAttribute(
    'data-light',
    'on'
  );
  await page.getByRole('button', { name: 'Delete keyframe', exact: true }).click();
  await expect(page.getByText(/Undo puts them back/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByLabel('Keyframe time')).toHaveValue('00:00:01.000');
});
