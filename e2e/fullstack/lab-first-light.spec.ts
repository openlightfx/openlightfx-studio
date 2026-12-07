import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const browser = process.env.OLFX_LAB_BROWSER ?? 'chromium';
if (!['chromium', 'firefox'].includes(browser)) throw new Error('Invalid lab browser');
test.use({ browserName: browser as 'chromium' | 'firefox' });
const { runLabScenario } = await import(pathToFileURL(`${process.cwd()}/e2e/lab/scenario.ts`).href);

function receipts() {
  return fs
    .readFileSync(process.env.OLFX_NDJSON!, 'utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        const event = JSON.parse(line);
        return event.event === 'command_received' ? [event] : [];
      } catch {
        return [];
      }
    });
}

test('LAB-FIRST-LIGHT discovery, naming, room, authored movie and real simulated playback', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(180_000);
  expect(process.env.OLFX_LAB_PLAYBACK ?? 'web').toBe('web');
  if (process.env.OLFX_LAB !== '1' || !process.env.OLFX_MEDIA_DIR?.includes('/.emby-stack/labs/'))
    throw new Error('Isolated lab required');
  const base = process.env.OLFX_EMBY_URL!;
  const headers = { 'X-Emby-Token': process.env.OLFX_API_KEY! };
  const endpoint = `${base}/OpenLightFX/Studio`;
  const rooms = await request.get(`${endpoint}/Rooms`, { headers });
  expect(rooms.ok()).toBeTruthy();
  for (const room of await rooms.json())
    expect((await request.delete(`${endpoint}/Rooms/${room.id}`, { headers })).ok()).toBeTruthy();
  const known = await request.get(`${endpoint}/Bulbs`, { headers });
  expect(known.ok()).toBeTruthy();
  for (const bulb of await known.json())
    expect(
      (await request.delete(`${endpoint}/Bulbs/${encodeURIComponent(bulb.id)}`, { headers })).ok()
    ).toBeTruthy();

  await page.goto(`${base}/web/index.html`);
  await page.getByText('admin', { exact: true }).click();
  await page.locator('input[type=password]').fill('openlightfx-test');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/#!\/home/, { timeout: 15000 });
  const webDeviceId = await page.evaluate(() => localStorage.getItem('_deviceId2'));
  expect(webDeviceId).toBeTruthy();
  await page.goto(`${base}/emby/OpenLightFX/studio/`);
  await expect(page).toHaveURL(/#\/bulbs$/);
  await expect(page).not.toHaveURL(/api_key/);
  const discovered = page.waitForResponse(
    (response) => response.url().endsWith('/Discover') && response.request().method() === 'POST',
    { timeout: 15000 }
  );
  await page.getByRole('button', { name: 'Find bulbs', exact: true }).click();
  const response = await discovered;
  expect(response.ok()).toBeTruthy();
  const result = await response.json();
  expect(result.foundCount).toBe(4);
  const expected = new Map([
    ['wiz:a8bbcc726564', 'Red target'],
    ['wiz:a8bbcc626c75', 'Blue neighbor'],
    ['wiz:a8bbcc677265', 'Green third'],
    ['wiz:a8bbcc776869', 'White fourth'],
  ]);
  expect(new Set(result.bulbs.map((bulb: { id: string }) => bulb.id))).toEqual(
    new Set(expected.keys())
  );
  for (const bulb of result.bulbs) {
    const row = page.getByRole('article').filter({ hasText: bulb.ipAddress });
    await row.getByLabel('Name this bulb').fill(expected.get(bulb.id)!);
    await row.getByRole('button', { name: 'Name bulb', exact: true }).click();
    await expect(
      page.getByRole('article', { name: expected.get(bulb.id), exact: true })
    ).toBeVisible();
  }
  const target = page.getByRole('article', { name: 'Red target', exact: true });
  const beforeIdentify = receipts().length;
  await target.getByRole('button', { name: 'Identify', exact: true }).click();
  await expect(target.getByRole('button', { name: 'Flashing…', exact: true })).toBeVisible();
  await expect(target.getByRole('button', { name: 'Identify', exact: true })).toBeVisible({
    timeout: 10000,
  });
  const identified = receipts().slice(beforeIdentify);
  expect(
    identified
      .filter((event) => event.bulb_id === 'red-target')
      .slice(0, 4)
      .map((event) => event.params.state)
  ).toEqual([false, true, false, true]);
  expect(identified.every((event) => event.bulb_id === 'red-target')).toBe(true);

  let beforePlayback = -1;
  await runLabScenario(page, request, testInfo, {
    webDeviceId: webDeviceId!,
    beforePlayback: () => (beforePlayback = receipts().length),
  });
  expect(beforePlayback).toBeGreaterThanOrEqual(0);
  const playback = receipts().slice(beforePlayback);
  const expectedCommands = {
    'red-target': [255, 0, 0],
    'blue-neighbor': [0, 0, 255],
    'green-third': [128, 0, 128],
    'white-fourth': [128, 0, 128],
  };
  for (const [bulbId, rgb] of Object.entries(expectedCommands))
    expect(
      playback.some(
        (event) =>
          event.bulb_id === bulbId &&
          event.command === 'setPilot' &&
          event.params.state === true &&
          Number(event.params.dimming) === 100 &&
          ['r', 'g', 'b'].every(
            (channel, index) => Math.abs(Number(event.params[channel]) - rgb[index]) <= 2
          )
      ),
      `Fresh playback command for ${bulbId}`
    ).toBe(true);
});
