import { expect } from '@playwright/test';
import fs from 'node:fs';
import { decodeTrack, encodeTrack } from '../../src/lib/domain';
import { seekToMs } from '../harness/browser';
import { requirement } from '../harness/requirement';

const movie = {
  itemId: 'm1',
  name: 'Clip Short',
  year: 2020,
  runtimeMs: 10_000,
  posterUrl: '',
};
const mediaInfo = {
  runtimeMs: 10_000,
  width: 320,
  height: 180,
  videoCodec: 'h264',
  hdr: false,
  colorTransfer: 'bt709',
  audioCodec: 'aac',
  proxy: {
    state: 'ready',
    encodedThroughMs: 10_000,
    fps: 24,
    keyframeIntervalMs: 500,
    width: 320,
    height: 180,
    editUrl: '/media/clip-a-h264.mp4',
  },
};

async function openEditor(
  page,
  rooms: unknown[] = [],
  bulbs: unknown[] = [],
  media: typeof mediaInfo = mediaInfo
) {
  await page.route('**/OpenLightFX/Studio/Items/*/SourceWorkspace', (route) =>
    route.fulfill({ json: { required: false, state: 'ready', progressPercent: 100 } })
  );
  await page.route('**/OpenLightFX/Studio/Session', (route) =>
    route.fulfill({ json: { accessToken: 'browser-test' } })
  );
  await page.route('**/OpenLightFX/Settings', (route) =>
    route.fulfill({ json: { photosensitivityMode: false } })
  );
  await page.route('**/OpenLightFX/Studio/Bulbs', (route) => route.fulfill({ json: bulbs }));
  await page.route('**/OpenLightFX/Studio/Items?*', (route) => route.fulfill({ json: [movie] }));
  await page.route('**/OpenLightFX/Studio/Items/m1', (route) => route.fulfill({ json: movie }));
  await page.route('**/OpenLightFX/Studio/Items/m1/MediaInfo', (route) =>
    route.fulfill({ json: media })
  );
  await page.route('**/OpenLightFX/Studio/Tracks?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/OpenLightFX/Studio/Rooms', (route) => route.fulfill({ json: rooms }));
  await page.route('**/OpenLightFX/Studio/Setup', (route) =>
    route.fulfill({ json: { roomCount: rooms.length } })
  );
  await page.route('**/OpenLightFX/Studio/CanManageRooms', (route) =>
    route.fulfill({ json: { canManageRooms: true } })
  );
  await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) =>
    route.fulfill({
      json: {
        configured: false,
        endpointConfigured: false,
        paired: false,
        pairingPending: false,
        pairingExpired: false,
        pairingState: 'none',
      },
    })
  );
  await page.route('**/OpenLightFX/Studio/Rooms/*/Routing', async (route) => {
    const requestChannels = route.request().postDataJSON().channels as Array<{
      id: string;
      spatialHint: string;
    }>;
    const bulbRows = bulbs as Array<{ id: string; position: string }>;
    const channels = requestChannels.map((channel) => {
      const position = channel.spatialHint
        .replace('SPATIAL_', '')
        .toLowerCase()
        .replaceAll('_', '-');
      return {
        channelId: channel.id,
        position,
        bulbIds: bulbRows.filter((bulb) => bulb.position === position).map((bulb) => bulb.id),
        foldedInto: [],
      };
    });
    return route.fulfill({ json: { channels, bulbs: [] } });
  });
  await page.route('**/OpenLightFX/Studio/Projects/*', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 404, body: 'Project sidecar not found' })
      : route.fulfill({ status: 204 })
  );
  await page.route('**/OpenLightFX/Studio/Tracks/*', async (route) => {
    if (route.request().method() === 'PUT') return route.fulfill({ status: 204, body: '' });
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await page.goto('/emby/OpenLightFX/studio/?api_key=browser-test#/edit/m1/new');
  await expect(page.getByLabel('Track title')).toHaveValue('Clip Short lighting');
  await expect(page.getByRole('slider', { name: 'Timeline ruler' })).toBeVisible();
  await page.locator('video').evaluate(
    (node) =>
      new Promise<void>((resolve) => {
        const video = node as HTMLVideoElement;
        if (video.readyState >= 2) resolve();
        else video.addEventListener('loadeddata', () => resolve(), { once: true });
      })
  );
}

async function saveTrackForSceneTest(page, updatedAt = '2026-12-10T18:00:00.0000000Z') {
  let trackBytes: Buffer | null = null;
  const summary = { trackId: 'clip-short', title: 'Clip Short lighting', itemId: 'm1', updatedAt };
  await page.route('**/OpenLightFX/Studio/Tracks?*', (route) =>
    route.fulfill({ json: trackBytes ? [summary] : [] })
  );
  await page.route('**/OpenLightFX/Studio/Tracks/*', async (route) => {
    if (route.request().method() === 'PUT') {
      trackBytes = Buffer.from((await route.request().postDataBuffer()) ?? Buffer.alloc(0));
      return route.fulfill({ json: { updatedAt } });
    }
    if (trackBytes)
      return route.fulfill({ body: trackBytes, contentType: 'application/octet-stream' });
    return route.fulfill({ status: 404, body: 'Track not found' });
  });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect(trackBytes?.length).toBeGreaterThan(0);
  return { trackId: summary.trackId, updatedAt };
}

async function addKeyframe(page, channel = 'Left') {
  const lane = page.locator('.lane-row').filter({ hasText: channel }).locator('.lane');
  const box = await lane.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(box!.x + box!.width * 0.3, box!.y + box!.height / 2);
  await expect(
    page.getByRole('button', { name: new RegExp(`${channel} keyframe at`) })
  ).toBeVisible();
}

requirement(
  'ED2-022 @browser a continuous brightness gesture previews and commits one undo action',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    const initial = await page.getByLabel('Brightness value').inputValue();
    const slider = page.getByRole('slider', { name: 'Brightness', exact: true });
    await slider.focus();
    await slider.evaluate((node) => {
      const input = node as HTMLInputElement;
      for (let value = 0; value < 100; value++) {
        input.value = String(value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await expect(page.getByLabel('Brightness value')).toHaveValue('99');
    await slider.blur();
    await page.keyboard.press('Control+z');
    await expect(page.getByLabel('Brightness value')).toHaveValue(initial);
    await expect(page.getByRole('heading', { name: 'Keyframe', exact: true })).toBeVisible();
  }
);

requirement(
  'ED2-022 @browser invalid brightness draft cannot serialize and Escape restores the committed value',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    const field = page.getByLabel('Brightness value');
    const before = await field.inputValue();
    await field.fill('12.5');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('alert')).toContainText('whole number');
    await field.press('Escape');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(field).toHaveValue(before);
  }
);

requirement(
  'ED2-021 @browser mixed RGB and Kelvin selection brightness edit preserves unrelated properties',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.getByLabel('Hex', { exact: true }).fill('ff0011');
    await page.getByLabel('Hex', { exact: true }).blur();
    await addKeyframe(page, 'Right');
    await page.getByRole('radio', { name: 'Kelvin', exact: true }).check();
    await page.getByRole('spinbutton', { name: 'Kelvin', exact: true }).fill('4100');
    await page.getByRole('spinbutton', { name: 'Kelvin', exact: true }).blur();
    await page.locator('.diamond.selected').focus();
    await page.keyboard.press('Control+a');
    await expect(page.getByRole('heading', { name: '2 selected keyframes' })).toBeVisible();
    await expect(page.getByLabel('Keyframe time')).toBeDisabled();
    await page.getByLabel('Brightness value').fill('37');
    await page.getByLabel('Brightness value').blur();
    const downloaded = page.waitForEvent('download');
    await fileMenu(page, '^Export');
    const file = await downloaded;
    const track = decodeTrack(fs.readFileSync((await file.path())!));
    expect(track.keyframes).toHaveLength(2);
    expect(track.keyframes.find((key) => key.channelId === 'left')).toMatchObject({
      brightness: 37,
      colorMode: 'RGB',
      color: { r: 255, g: 0, b: 17 },
    });
    expect(track.keyframes.find((key) => key.channelId === 'right')).toMatchObject({
      brightness: 37,
      colorMode: 'COLOR_TEMPERATURE',
      colorTemperature: 4100,
    });
  }
);

requirement(
  'ED2-018 @browser repeated nudge is one undoable action with unchanged values',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    const before = await page.getByLabel('Keyframe time').inputValue();
    await page.locator('.diamond.selected').focus();
    await page.keyboard.down('.');
    await page.keyboard.down('.');
    await page.keyboard.down('.');
    await page.keyboard.up('.');
    await expect(page.getByLabel('Keyframe time')).not.toHaveValue(before);
    await page.keyboard.press('Control+z');
    await expect(page.getByLabel('Keyframe time')).toHaveValue(before);
    await expect(page.locator('.diamond.selected')).toHaveCount(1);
  }
);

requirement(
  'ED2-018 @browser Add at an occupied playhead selects the existing key instead of searching another gap',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await seekToMs(page, 3000);
    await expect
      .poll(() => page.locator('video').evaluate((node) => (node as HTMLVideoElement).currentTime))
      .toBeCloseTo(3, 2);
    await page.keyboard.press('k');
    const downloaded = page.waitForEvent('download');
    await fileMenu(page, '^Export');
    const file = await downloaded;
    const track = decodeTrack(fs.readFileSync((await file.path())!));
    expect(track.keyframes).toHaveLength(1);
    await expect(page.locator('.diamond.selected')).toHaveCount(1);
  }
);

requirement(
  'ED2-028 @browser manual marker add rename time and delete persist through movie scene-cut API',
  async ({ page }) => {
    let persisted: any = {
      itemId: 'm1',
      status: 'ready',
      detector: { name: 'ContentDetector', threshold: 27, fps: 24, minSceneLen: 15 },
      durationSeconds: 30,
      cuts: [],
      markers: [],
      updatedAt: '',
    };
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: persisted })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts/Markers**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const id = url.pathname.split('/').at(-1);
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        persisted.markers.push({ id: 'manual-1', ...body, kind: 'manual' });
      } else if (request.method() === 'PUT') {
        persisted.markers = persisted.markers.map((marker: any) =>
          marker.id === id ? { ...marker, ...request.postDataJSON() } : marker
        );
      } else if (request.method() === 'DELETE') {
        persisted.markers = persisted.markers.filter((marker: any) => marker.id !== id);
      }
      persisted.cuts = persisted.markers.map((marker: any) => marker.timeMs / 1000);
      return route.fulfill({ json: persisted });
    });
    await openEditor(page);
    await page.getByRole('slider', { name: 'Timeline ruler' }).focus();
    await page.keyboard.press('m');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Track settings…' }).click();
    await page.getByRole('tab', { name: 'Scene markers (1)', exact: true }).click();
    const name = page.getByRole('textbox', { name: /^Marker name/ });
    await name.fill('Opening');
    await name.blur();
    const time = page.getByRole('textbox', { name: /^Marker time/ });
    await time.fill('00:00:02.500');
    await time.blur();
    await expect(
      page.getByRole('button', { name: 'Marker Opening at 00:00:02.500', exact: true })
    ).toBeVisible();
    await expect.poll(() => persisted.markers).toHaveLength(1);
    expect(persisted.markers[0]).toMatchObject({ label: 'Opening', timeMs: 2500, kind: 'manual' });
    await page.getByRole('button', { name: 'Delete marker Opening', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Scene markers (0)', exact: true })).toBeVisible();
    await expect.poll(() => persisted.markers).toHaveLength(0);
    await expect(
      page.getByRole('button', { name: 'Marker Opening at 00:00:02.500', exact: true })
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  }
);

requirement(
  'ED2-024 @browser incoming fade handle previews duration preserves arrival and supports Undo and Escape',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.getByLabel('Fade type').selectOption('LINEAR');
    await page.getByLabel('Fade length').fill('500');
    await page.getByLabel('Fade length').blur();
    const arrival = await page.getByLabel('Keyframe time').inputValue();
    const ruler = await page.getByRole('slider', { name: 'Timeline ruler' }).boundingBox();
    const handle = page.getByRole('button', { name: 'Incoming fade start', exact: true });
    let box = await handle.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(ruler!.x + ruler!.width * 0.2, box!.y + box!.height / 2, { steps: 4 });
    await expect(page.getByLabel('Fade length')).toHaveValue('1000');
    await expect(page.getByLabel('Keyframe time')).toHaveValue(arrival);
    await page.mouse.up();
    await handle.focus();
    await page.keyboard.press('Control+z');
    await expect(page.getByLabel('Fade length')).toHaveValue('500');
    box = await handle.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(ruler!.x + ruler!.width * 0.2, box!.y + box!.height / 2);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByLabel('Fade length')).toHaveValue('500');
  }
);

requirement(
  'EDIT-001 @browser the timeline ruler is the only time slider, shows proxy progress and moves the playhead',
  async ({ page }) => {
    const buildingMedia = structuredClone(mediaInfo);
    buildingMedia.proxy.state = 'building';
    buildingMedia.proxy.encodedThroughMs = 5000;
    await openEditor(page, [], [], buildingMedia);
    const ruler = page.getByRole('slider', { name: 'Timeline ruler' });
    await expect(page.getByRole('slider', { name: 'Timeline ruler' })).toHaveCount(1);
    await expect(page.locator('[data-minimap]')).toHaveCount(0);
    await expect(page.locator('video')).not.toHaveAttribute('controls', '');
    const horizon = page.locator('.ruler');
    const processedWidth = async () =>
      Number.parseFloat(
        await horizon.evaluate((node) => getComputedStyle(node).getPropertyValue('--proxy-horizon'))
      );
    await expect.poll(processedWidth).toBeGreaterThan(0);
    await expect(page.locator('.timeline')).toHaveScreenshot('timeline-proxy-half-processed.png');
    const before = await processedWidth();
    buildingMedia.proxy.encodedThroughMs = 7500;
    await expect.poll(processedWidth).toBeGreaterThan(before);
    const box = await ruler.boundingBox();
    expect(box).toBeTruthy();
    await page.mouse.click(box!.x + box!.width * 0.25, box!.y + box!.height / 2);
    await expect
      .poll(async () => Math.abs(Number(await ruler.getAttribute('aria-valuenow')) - 2500))
      .toBeLessThanOrEqual(42);
    await expect
      .poll(() => page.locator('video').evaluate((node) => (node as HTMLVideoElement).currentTime))
      .toBeCloseTo(2.5, 1);
  }
);

requirement('EDIT-002 @browser dragging the ruler scrubs continuously', async ({ page }) => {
  await openEditor(page);
  const ruler = page.getByRole('slider', { name: 'Timeline ruler' });
  const box = await ruler.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + box!.width * 0.1, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.2, box!.y + box!.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => Math.abs(Number(await ruler.getAttribute('aria-valuenow')) - 2000))
    .toBeLessThanOrEqual(42);
});

requirement(
  'EDIT-003 @browser clicking empty lane adds and selects a keyframe',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await expect(page.getByRole('heading', { name: 'Keyframe' })).toBeVisible();
    await expect(page.locator('.diamond')).toHaveCount(1);
  }
);

requirement(
  'EDIT-004 @browser lane headers use the selected room routing and bulb names',
  async ({ page }) => {
    const room = {
      id: 'room-1',
      name: 'Living Room',
      screen: { deviceId: 'screen-1', deviceName: 'TV', appName: 'Emby' },
      bulbs: [{ id: 'lamp-1', position: 'left', follows: null }],
      updatedAt: 'v1',
    };
    await openEditor(page, [room], [{ id: 'lamp-1', name: 'Desk lamp', position: 'left' }]);
    await expect(page.locator('.lane-name').filter({ hasText: 'Left — Desk lamp' })).toBeVisible();
    await expect(
      page.locator('.lane-name').filter({ hasText: 'Right — no bulbs reached' })
    ).toBeVisible();
  }
);

requirement(
  'EDIT-005 @browser File Close asks before leaving an unsaved track',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toContainText('Save changes to Clip Short lighting?');
    await page.getByRole('button', { name: /Don’t save|Don't save/ }).click();
    await expect(page).toHaveURL(/#\/movie\/m1$/);
  }
);

requirement(
  'EDIT-006 @browser Edit menu undo and redo reverse a keyframe insertion',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('menuitem', { name: /Undo/ }).click();
    await expect(page.locator('.lane-canvas').first()).toHaveAttribute('data-keyframe-count', '0');
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('menuitem', { name: 'Redo' }).click();
    await expect(page.locator('.lane-canvas').first()).toHaveAttribute('data-keyframe-count', '1');
  }
);

requirement(
  'EDIT-007 @browser transport controls play pause skip and step the movie',
  async ({ page }) => {
    await openEditor(page);
    const video = page.locator('video');
    await page.getByRole('button', { name: 'Skip forward 5 seconds' }).click();
    await expect
      .poll(() => video.evaluate((node) => (node as HTMLVideoElement).currentTime))
      .toBeCloseTo(5, 0);
    await page.getByRole('button', { name: 'Next frame' }).click();
    await expect
      .poll(() => video.evaluate((node) => (node as HTMLVideoElement).currentTime))
      .toBeGreaterThan(5);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  }
);

requirement('EDIT-008 @browser inspector edits the selected keyframe values', async ({ page }) => {
  await openEditor(page);
  await addKeyframe(page);
  await page.getByLabel('Brightness value').fill('40');
  await expect(page.getByLabel('Brightness value')).toHaveValue('40');
  await page.getByLabel('Fade type').selectOption('LINEAR');
  await page.getByLabel('Fade length').fill('500');
  await expect(page.getByLabel('Fade type')).toHaveValue('LINEAR');
  await expect(page.getByLabel('Fade length')).toHaveValue('500');
});

requirement(
  'EDIT-010 @browser without a room authoring and saving remain available while preview is disabled',
  async ({ page }) => {
    await openEditor(page);
    await expect(
      page.getByRole('status').filter({ hasText: 'Set up a room to preview on your lights' })
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'No room' })).toBeDisabled();
    await expect(page.getByRole('switch', { name: 'Lights' })).toBeDisabled();
    await addKeyframe(page);
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: /^Save/ }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  }
);

requirement(
  'EDIT-011 @browser the save state reflects edits and successful save',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: /^Save/ }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  }
);

requirement(
  'WATCH-001 @browser Watch in Emby saves a dirty track, activates it, and opens the movie',
  async ({ page }) => {
    const room = {
      id: 'room-1',
      name: 'Living Room',
      screen: { deviceId: 'screen-1', deviceName: 'Theater TV', appName: 'Emby' },
      bulbs: [],
      updatedAt: 'v1',
    };
    await openEditor(page, [room]);
    await addKeyframe(page);
    let saved = false;
    let activated = false;
    page.on('request', (request) => {
      if (request.method() === 'PUT' && request.url().includes('/OpenLightFX/Studio/Tracks/'))
        saved = true;
      if (request.method() === 'POST' && request.url().includes('/ActiveTrack')) activated = saved;
    });
    await page.route('**/OpenLightFX/Studio/Items/m1/ActiveTrack', (route) =>
      route.fulfill({
        json: {
          trackId: 'clip-short-lighting',
          embyUrl: `${new URL(page.url()).origin}/web/index.html#!/item?id=m1`,
        },
      })
    );
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Watch in Emby' }).click();
    const popup = await popupPromise;
    await expect(popup).toHaveURL(/\/web\/index\.html/);
    await expect(page.getByText(/Start Clip Short on Theater TV/)).toBeVisible();
    expect(saved).toBe(true);
    expect(activated).toBe(true);
  }
);

requirement(
  'WATCH-001 @browser save failure prevents track activation and closes the reserved Emby window',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    let activated = false;
    await page.route('**/OpenLightFX/Studio/Tracks/**', (route) =>
      route.fulfill({ status: 500, body: 'Track storage unavailable' })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/ActiveTrack', (route) => {
      activated = true;
      return route.fulfill({
        json: { trackId: 'unexpected', embyUrl: '/web/index.html#!/item?id=m1' },
      });
    });
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Watch in Emby' }).click();
    const popup = await popupPromise;
    await expect.poll(() => popup.isClosed()).toBe(true);
    await expect(page.getByRole('alert')).toContainText('Track storage unavailable');
    expect(activated).toBe(false);
  }
);

requirement(
  'WATCH-001 @browser a blocked popup reports the problem without saving or activating',
  async ({ page }) => {
    await page.addInitScript(() => {
      window.open = () => null;
    });
    await openEditor(page);
    await addKeyframe(page);
    const writes: string[] = [];
    page.on('request', (request) => {
      if (
        (request.method() === 'PUT' && request.url().includes('/Studio/Tracks/')) ||
        (request.method() === 'POST' && request.url().endsWith('/ActiveTrack'))
      )
        writes.push(request.url());
    });
    await page.getByRole('button', { name: 'Watch in Emby', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Allow pop-ups');
    expect(writes).toEqual([]);
    await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  }
);

requirement(
  'WATCH-001 @browser activation failure closes the reserved window and preserves the saved track',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.route('**/OpenLightFX/Studio/Items/m1/ActiveTrack', (route) =>
      route.fulfill({ status: 500, json: { message: 'Track selection unavailable' } })
    );
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Watch in Emby' }).click();
    const popup = await popupPromise;
    await expect.poll(() => popup.isClosed()).toBe(true);
    await expect(page.getByRole('alert')).toContainText('Track selection unavailable');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  }
);

requirement(
  'EDIT-014 @browser changing layout adds channels and confirms removal with keyframes',
  async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Track settings…' }).click();
    await page.getByLabel('Track layout').selectOption('LAYOUT_3_0');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.locator('.lane-name', { hasText: 'Center' })).toBeVisible();
    const center = (await page
      .locator('.lane-row')
      .filter({ hasText: 'Center' })
      .locator('.lane')
      .boundingBox())!;
    for (const fraction of [0.2, 0.3, 0.4, 0.5])
      await page.mouse.click(center.x + center.width * fraction, center.y + center.height / 2);
    page.once('dialog', async (dialog) => {
      expect(dialog.message()).toContain('Remove Center and its 4 keyframes?');
      await dialog.dismiss();
    });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Track settings…' }).click();
    await page.getByLabel('Track layout').selectOption('LAYOUT_2_0');
    await expect(page.getByLabel('Track layout')).toHaveValue('LAYOUT_3_0');
  }
);

requirement(
  'MEDIA-016 @browser missing and building proxies queue a seek until the encoded horizon catches up',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Items/m1/MediaInfo', (route) =>
      route.fulfill({ json: mediaInfo })
    );
    await openEditor(page);
    let reads = 0;
    await page.route('**/OpenLightFX/Studio/Items/m1/MediaInfo', (route) =>
      route.fulfill({
        json: {
          ...mediaInfo,
          proxy: {
            ...mediaInfo.proxy,
            state: reads++ === 0 ? 'missing' : reads < 3 ? 'building' : 'ready',
            encodedThroughMs: reads < 3 ? 1000 : 10000,
          },
        },
      })
    );
    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
    const box = (await page.getByRole('slider', { name: 'Timeline ruler' }).boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
    await expect(page.getByText(/Still encoding to/)).toBeVisible();
    await expect
      .poll(
        () =>
          page
            .locator('video')
            .evaluate((node) => Math.abs((node as HTMLVideoElement).currentTime - 9)),
        { timeout: 10000 }
      )
      .toBeLessThan(0.042);
  }
);

requirement(
  'SAVE-003 @browser failed sidecar writes are retried with the latest token and in-flight edits survive Save',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    let writes = 0;
    let release: (() => Promise<void>) | undefined;
    await page.route('**/OpenLightFX/Studio/Tracks/*', async (route) => {
      writes++;
      if (writes === 2) expect(route.request().headers()['if-match']).toBe('v1');
      if (writes === 3) {
        await new Promise<void>((resolve) => {
          release = async () => {
            await route.fulfill({ json: { updatedAt: 'v3' } });
            resolve();
          };
        });
        return;
      }
      await route.fulfill({ json: { updatedAt: `v${writes}` } });
    });
    let sidecars = 0;
    await page.route('**/OpenLightFX/Studio/Projects/*', (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ status: 404, body: 'Project sidecar not found' });
      return sidecars++ === 0
        ? route.fulfill({ status: 500, body: 'Sidecar disk full' })
        : route.fulfill({ status: 204 });
    });
    await fileMenu(page, '^Save');
    await expect(page.getByRole('alert')).toContainText('Sidecar disk full');
    await expect(page.getByText('Saving…', { exact: true })).toHaveCount(0);
    await fileMenu(page, '^Save');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.getByLabel('Track title').fill('Snapshot title');
    await fileMenu(page, '^Save');
    await expect.poll(() => Boolean(release)).toBe(true);
    await page.getByLabel('Track title').fill('Edited during Save');
    await release!();
    await expect(page.getByText('Saving…', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Track title')).toHaveValue('Edited during Save');
    await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  }
);

requirement(
  'EDIT-006 @browser channel headers select defaults and Help dialogs trap focus and close with Escape',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.locator('.lane-name').first().click();
    await expect(page.getByLabel('Channel default color')).toBeVisible();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'How Studio works' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Keyboard shortcuts');
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
);

requirement(
  'PREV-008 @browser takeover is explicit and Cancel never starts frame dispatch',
  async ({ page }) => {
    const room = {
      id: 'room-1',
      name: 'Living Room',
      screen: { deviceId: 'screen-1', deviceName: 'TV' },
      bulbs: [{ id: 'lamp-1', position: 'left' }],
      updatedAt: 'v1',
    };
    await openEditor(page, [room], [{ id: 'lamp-1', name: 'Desk lamp', position: 'left' }]);
    const starts: boolean[] = [];
    let frames = 0;
    await page.route('**/OpenLightFX/Studio/Preview/Start', (route) => {
      const takeover = route.request().postDataJSON().takeover;
      starts.push(takeover);
      return takeover
        ? route.fulfill({ json: { active: true } })
        : route.fulfill({ status: 409, json: { message: 'playback_active' } });
    });
    await page.route('**/OpenLightFX/Studio/Preview/Frame', (route) => {
      frames++;
      return route.fulfill({ json: { active: true } });
    });
    await page.route('**/OpenLightFX/Studio/Preview/Stop', (route) => route.fulfill({ json: {} }));
    const first = page.waitForEvent('dialog');
    const cancelled = page.getByRole('switch', { name: 'Lights', exact: true }).click();
    await (await first).dismiss();
    await cancelled;
    expect(starts).toEqual([false]);
    expect(frames).toBe(0);
    await expect(page.getByRole('switch', { name: 'Lights', exact: true })).toHaveAttribute(
      'aria-checked',
      'false'
    );
    const second = page.waitForEvent('dialog');
    const accepted = page.getByRole('switch', { name: 'Lights', exact: true }).click();
    await (await second).accept();
    await accepted;
    await expect.poll(() => frames).toBeGreaterThan(0);
    expect(starts).toEqual([false, false, true]);
    await page.getByRole('switch', { name: 'Lights on', exact: true }).click();
  }
);

requirement(
  'EDIT-009 @browser a named preview failure turns Lights off and keeps authoring available',
  async ({ page }) => {
    const room = {
      id: 'room-1',
      name: 'Living Room',
      screen: { deviceId: 'screen-1', deviceName: 'TV' },
      bulbs: [{ id: 'lamp-1', position: 'left' }],
      updatedAt: 'v1',
    };
    await openEditor(page, [room], [{ id: 'lamp-1', name: 'Desk lamp', position: 'left' }]);
    await page.route('**/OpenLightFX/Studio/Preview/Start', (route) =>
      route.fulfill({ json: { active: true } })
    );
    await page.route('**/OpenLightFX/Studio/Preview/Frame', (route) =>
      route.fulfill({ status: 500, json: { message: "Bulb 'lamp-1' did not answer" } })
    );
    await page.route('**/OpenLightFX/Studio/Preview/Stop', (route) => route.fulfill({ json: {} }));
    await page.getByRole('switch', { name: 'Lights', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(
      "Living Room's bulbs didn't answer: Desk lamp"
    );
    await expect(page.getByRole('switch', { name: 'Lights', exact: true })).toHaveAttribute(
      'aria-checked',
      'false'
    );
    await addKeyframe(page);
    await expect(page.locator('.diamond')).toHaveCount(1);
  }
);

async function fileMenu(page, item: string) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(item) }).click();
}

const illuminationSourceRevision = 'a'.repeat(64);
const illuminationBoundaryRevision = 'b'.repeat(64);

function sceneCutsFixture() {
  return {
    itemId: 'm1',
    status: 'ready',
    detector: { name: 'ContentDetector', threshold: 27, fps: 24, minSceneLen: 15 },
    durationSeconds: 10,
    cuts: [],
    markers: [],
    updatedAt: 'cuts-v1',
    sourceRevision: illuminationSourceRevision,
    boundaryRevision: illuminationBoundaryRevision,
  };
}

function illuminationJobFixture(
  request: any,
  id: string,
  status: string,
  overrides: Record<string, unknown> = {}
) {
  const selectedScenes = request.selectedScenes;
  return {
    id,
    itemId: request.itemId,
    status,
    state: status,
    error: '',
    workerStatus: status,
    resultAvailable: false,
    scenes: {
      total: selectedScenes.length,
      resolved: status === 'completed' ? selectedScenes.length : 0,
      unresolved: status === 'completed' ? 0 : selectedScenes.length,
    },
    errorCode: status === 'failed' ? 'worker_unpaired' : '',
    message:
      status === 'failed'
        ? 'No paired LiMo worker is configured; no inference was submitted.'
        : `Job ${status}.`,
    boundaryFingerprint: 'fingerprint-v1',
    sourceRevision: request.expectedSourceRevision,
    boundaryRevision: request.expectedBoundaryRevision,
    plannerVersion: 'planner-v1',
    layout: request.layout,
    trackId: request.trackId,
    trackRevision: request.trackRevision,
    intent: request.intent,
    createdAt: '2026-12-10T18:00:00Z',
    selectedScenes,
    ...overrides,
  };
}

function reviewDraftFixture(
  request: any,
  options: {
    sourceRevision?: string;
    malformed?: boolean;
    partial?: boolean;
    reviewOnly?: boolean;
    supportRanges?: Array<{ startMs: number; endMs: number; reason: string }>;
    unresolvedRanges?: Array<{ startMs: number; endMs: number; reason: string }>;
    keyframes: unknown[];
  }
) {
  const selectedScenes = request.selectedScenes as Array<{ startMs: number; endMs: number }>;
  return {
    reviewState: 'scene-evidence',
    applyAllowed: false,
    applyEligible: false,
    partialOptInRequired: options.partial ?? options.reviewOnly ?? false,
    intent: 'private',
    warning: 'Controlled test draft; not produced by model inference.',
    itemId: request.itemId,
    trackId: request.trackId,
    trackRevision: request.trackRevision,
    layout: request.layout,
    sourceRevision: options.sourceRevision ?? request.expectedSourceRevision,
    boundaryRevision: request.expectedBoundaryRevision,
    profileId: 'controlled-fixture',
    modelManifestDigest: 'manifest-test',
    inputHdr: false,
    inputColorTransfer: 'bt709',
    inputToneMap: 'none',
    artifactSha256: 'artifact-test',
    projectionVersion: 'projection-test',
    bakeVersion: 'bake-test',
    selectionReason: 'mock result fixture',
    selectedScenes,
    supportedRangesMs:
      options.supportRanges ??
      selectedScenes.map((scene) => ({ ...scene, reason: 'controlled support window' })),
    coverage: selectedScenes.map((scene) => ({
      ...scene,
      status: options.partial || options.reviewOnly ? 'partial' : 'worker-reported',
      reason:
        options.partial || options.reviewOnly ? 'partial fixture coverage' : 'covered fixture',
    })),
    unresolvedRanges:
      options.unresolvedRanges ??
      (options.partial
        ? [
            {
              startMs: selectedScenes[0].startMs + 5000,
              endMs: selectedScenes[0].startMs + 6000,
              reason: 'fixture unresolved interval',
            },
          ]
        : options.reviewOnly
          ? [
              {
                startMs: selectedScenes[0].startMs,
                endMs: selectedScenes[0].endMs,
                reason: 'sparse observed support',
              },
            ]
          : []),
    workerUnresolvedRangesMs: [],
    generatedKeyframes: options.keyframes,
    resultRevision: 'fixture-result-v1',
    ...(options.malformed ? { coverage: [] } : {}),
  };
}

function reviewResultFixture(
  request: any,
  details: any[],
  options: {
    jobId?: string;
    message?: string;
    applyEligible?: boolean;
    reviewState?: string;
    supportedRangesMs?: Array<{ startMs: number; endMs: number; reason: string }>;
    unresolvedRanges?: Array<{ startMs: number; endMs: number; reason: string }>;
    generatedKeyframes?: unknown[];
  } = {}
) {
  const selectedScenes = request.selectedScenes as Array<{ startMs: number; endMs: number }>;
  const supportedRangesMs =
    options.supportedRangesMs ?? details.flatMap((detail) => detail.supportedRangesMs);
  const unresolvedRanges =
    options.unresolvedRanges ?? details.flatMap((detail) => detail.unresolvedRanges);
  const applyEligible = options.applyEligible ?? true;
  const partialOptInRequired =
    unresolvedRanges.length > 0 || details.some((detail) => detail.partialOptInRequired);
  const result = {
    reviewState:
      options.reviewState ??
      (applyEligible ? (partialOptInRequired ? 'ready_partial' : 'ready') : 'review_only'),
    applyAllowed: applyEligible,
    applyEligible,
    partialOptInRequired,
    warning: 'Controlled merged result; Studio applies only the merged supported ranges.',
    itemId: request.itemId,
    trackId: request.trackId,
    trackRevision: request.trackRevision,
    intent: request.intent,
    layout: request.layout,
    sourceRevision: details[0]?.sourceRevision ?? request.expectedSourceRevision,
    boundaryRevision: details[0]?.boundaryRevision ?? request.expectedBoundaryRevision,
    profileId: 'controlled-fixture',
    modelManifestDigest: 'manifest-test',
    inputHdr: false,
    inputColorTransfer: 'bt709',
    inputToneMap: 'none',
    selectedScenes,
    coverage: selectedScenes.map((scene) => ({
      ...scene,
      status: partialOptInRequired ? 'partial' : 'covered',
      reason: partialOptInRequired ? 'supported evidence windows leave gaps' : 'complete coverage',
    })),
    supportedRangesMs,
    workerUnresolvedRangesMs: details.flatMap((detail) => detail.workerUnresolvedRangesMs ?? []),
    unresolvedRanges,
    generatedKeyframes:
      options.generatedKeyframes ?? details.flatMap((detail) => detail.generatedKeyframes),
    sceneDetails: details,
    resultRevision: 'merged-controlled-result-v1',
  };
  return {
    jobId: options.jobId ?? '',
    applyContractVersion: 1,
    applyEligible,
    available: true,
    errorCode: '',
    message: options.message ?? 'Controlled completed merged result.',
    result,
    scenes: details,
  };
}

requirement(
  'ILLUM-006 @browser selected scene job reports worker failure without changing the track',
  async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window.crypto, 'randomUUID', { configurable: true, value: undefined });
      Object.defineProperty(window.crypto, 'subtle', { configurable: true, value: undefined });
    });
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'ready',
          canSubmit: true,
          profiles: ['selected-scene'],
        },
      })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    const submitted: unknown[] = [];
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', async (route) => {
      const body = route.request().postDataJSON();
      submitted.push(body);
      if (submitted.length === 1)
        return route.fulfill({
          status: 503,
          json: { message: 'Temporary response loss; retry safely.' },
        });
      if (submitted.length === 2)
        return route.fulfill({ status: 429, json: { message: 'Rate limited; retry shortly.' } });
      if (submitted.length === 3)
        return route.fulfill({ status: 401, json: { message: 'Emby authorization expired.' } });
      if (submitted.length === 4)
        return route.fulfill({
          status: 403,
          json: { message: 'Admin authorization is unavailable.' },
        });
      return route.fulfill({
        json: { job: illuminationJobFixture(body, 'job-illum-1', 'failed') },
      });
    });
    await openEditor(page);
    const savedTrack = await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.getByRole('group', { name: 'Scenes to analyze' })).toBeVisible();
    await page.getByRole('checkbox', { name: /0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.getByText(/Temporary response loss/)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Track title')).toHaveValue('Clip Short lighting');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.getByText('Submission response not confirmed')).toBeVisible();
    await page.getByRole('button', { name: 'Retry \/ recover submission' }).last().click();
    await expect(page.locator('.worker-error')).toContainText('Rate limited; retry shortly.');
    await expect(page.getByText('Submission response not confirmed')).toBeVisible();
    const pendingAfterRateLimit = await page.evaluate(
      () =>
        Object.entries(localStorage).find(([key]) =>
          key.startsWith('openlightfx.scene-illumination.pending.v1:')
        )?.[1] ?? null
    );
    expect(pendingAfterRateLimit).toBeTruthy();
    await page.getByRole('button', { name: 'Retry \/ recover submission' }).last().click();
    await expect(page.locator('.worker-error')).toContainText('Emby authorization expired');
    await expect(page.getByText('Submission response not confirmed')).toBeVisible();
    const pendingAfterUnauthorized = await page.evaluate(
      () =>
        Object.entries(localStorage).find(([key]) =>
          key.startsWith('openlightfx.scene-illumination.pending.v1:')
        )?.[1] ?? null
    );
    expect(pendingAfterUnauthorized).toBeTruthy();
    await page.getByRole('button', { name: 'Retry \/ recover submission' }).last().click();
    await expect(page.locator('.worker-error')).toContainText('Admin authorization is unavailable');
    await expect(page.getByText('Submission response not confirmed')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Retry \/ recover submission' }).last()
    ).toBeVisible();
    await page.getByRole('button', { name: 'Retry \/ recover submission' }).last().click();
    await expect(page.getByText('Job failed')).toBeVisible();
    await expect(page.locator('.worker-error')).toContainText(
      'No paired LiMo worker is configured'
    );
    expect(submitted).toHaveLength(5);
    expect(submitted[0]).toEqual(submitted[1]);
    expect(submitted[1]).toEqual(submitted[2]);
    expect(submitted[2]).toEqual(submitted[3]);
    expect(submitted[3]).toEqual(submitted[4]);
    const request = submitted[0] as Record<string, unknown>;
    expect(Object.keys(request).sort()).toEqual(
      [
        'expectedBoundaryRevision',
        'expectedSourceRevision',
        'idempotencyKey',
        'intent',
        'itemId',
        'layout',
        'selectedScenes',
        'trackId',
        'trackRevision',
      ].sort()
    );
    expect(request).toMatchObject({
      itemId: 'm1',
      trackId: savedTrack.trackId,
      trackRevision: savedTrack.updatedAt,
      intent: 'private',
      expectedSourceRevision: illuminationSourceRevision,
      expectedBoundaryRevision: illuminationBoundaryRevision,
      layout: 'LAYOUT_2_0',
      selectedScenes: [{ startMs: 0, endMs: 10000 }],
    });
    expect(request.trackId).toBe(savedTrack.trackId);
    expect(request.trackRevision).toBe(savedTrack.updatedAt);
    expect(request.idempotencyKey).toMatch(/^[0-9a-f]{32}$/);
    await page.getByRole('button', { name: 'Screen zones' }).click();
    await expect(page.getByText(/The preview is taken around/)).toBeVisible();
  }
);

requirement(
  'ILLUM-006 @browser late POST response for another movie cannot replace its current job state',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({ json: { protocolVersion: 1, engineState: 'ready', canSubmit: true } })
    );
    await page.route('**/OpenLightFX/Studio/Items/m2', (route) =>
      route.fulfill({
        json: { itemId: 'm2', name: 'Next Movie', year: 2021, runtimeMs: 10000, posterUrl: '' },
      })
    );
    await page.route('**/OpenLightFX/Studio/Items/m2/MediaInfo', (route) =>
      route.fulfill({ json: mediaInfo })
    );
    await page.route('**/OpenLightFX/Studio/Items/m2/SceneCuts', (route) =>
      route.fulfill({ json: { ...sceneCutsFixture(), itemId: 'm2' } })
    );
    let releasePost!: () => void;
    let markPostStarted!: () => void;
    const postGate = new Promise<void>((resolve) => (releasePost = resolve));
    const postStarted = new Promise<void>((resolve) => (markPostStarted = resolve));
    let requestBody: any;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', async (route) => {
      requestBody = route.request().postDataJSON();
      markPostStarted();
      await postGate;
      return route.fulfill({
        json: { job: illuminationJobFixture(requestBody, 'late-job-m1', 'preparing') },
      });
    });
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByRole('checkbox', { name: /0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await postStarted;
    await page.evaluate(() => {
      location.hash = '#/edit/m2/new';
    });
    await expect(page.getByLabel('Track title')).toHaveValue('Next Movie lighting');
    releasePost();
    await expect(page.getByText('Job preparing', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cancel job' })).toHaveCount(0);
    expect(requestBody.itemId).toBe('m1');
  }
);

requirement(
  'ILLUM-006 @browser late cancellation response for another movie cannot replace current job state',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({ json: { protocolVersion: 1, engineState: 'ready', canSubmit: true } })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    await page.route('**/OpenLightFX/Studio/Items/m2', (route) =>
      route.fulfill({
        json: { itemId: 'm2', name: 'Next Movie', year: 2021, runtimeMs: 10000, posterUrl: '' },
      })
    );
    await page.route('**/OpenLightFX/Studio/Items/m2/MediaInfo', (route) =>
      route.fulfill({ json: mediaInfo })
    );
    await page.route('**/OpenLightFX/Studio/Items/m2/SceneCuts', (route) =>
      route.fulfill({ json: { ...sceneCutsFixture(), itemId: 'm2' } })
    );
    let body: any;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', (route) => {
      body = route.request().postDataJSON();
      return route.fulfill({
        json: { job: illuminationJobFixture(body, 'cancel-late-job-m1', 'preparing') },
      });
    });
    let releaseDelete!: () => void;
    let markDeleteStarted!: () => void;
    const deleteGate = new Promise<void>((resolve) => (releaseDelete = resolve));
    const deleteStarted = new Promise<void>((resolve) => (markDeleteStarted = resolve));
    await page.route(
      '**/OpenLightFX/Studio/SceneIllumination/cancel-late-job-m1',
      async (route) => {
        if (route.request().method() !== 'DELETE')
          return route.fulfill({
            json: { job: illuminationJobFixture(body, 'cancel-late-job-m1', 'preparing') },
          });
        markDeleteStarted();
        await deleteGate;
        return route.fulfill({
          json: { job: illuminationJobFixture(body, 'cancel-late-job-m1', 'canceled') },
        });
      }
    );
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByRole('checkbox', { name: /0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.getByRole('button', { name: 'Cancel job' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel job' }).click();
    await deleteStarted;
    await page.evaluate(() => (location.hash = '#/edit/m2/new'));
    await expect(page.getByLabel('Track title')).toHaveValue('Next Movie lighting');
    releaseDelete();
    await expect(page.getByText('Job canceled', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cancel job' })).toHaveCount(0);
    expect(body.itemId).toBe('m1');
  }
);

requirement(
  'ILLUM-006 @browser polls real nonterminal states and recovers transient poll and cancel failures',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'ready',
          canSubmit: true,
          profiles: ['selected-scene'],
        },
      })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    let body: any;
    let reads = 0;
    let deleteCount = 0;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', async (route) => {
      body = route.request().postDataJSON();
      return route.fulfill({
        json: { job: illuminationJobFixture(body, 'job-illum-2', 'preparing') },
      });
    });
    await page.route('**/OpenLightFX/Studio/SceneIllumination/job-illum-2', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCount++;
        if (deleteCount === 1)
          return route.fulfill({
            status: 409,
            json: { message: 'Worker cancellation is not confirmed yet.' },
          });
        return route.fulfill({
          json: { job: illuminationJobFixture(body, 'job-illum-2', 'canceling') },
        });
      }
      reads++;
      if (reads === 1)
        return route.fulfill({ status: 503, json: { message: 'Temporary polling failure.' } });
      if (reads === 2)
        return route.fulfill({
          json: { job: illuminationJobFixture(body, 'job-illum-2', 'inference') },
        });
      if (reads === 3 || reads === 4)
        return route.fulfill({
          json: { job: illuminationJobFixture(body, 'job-illum-2', 'reconstructing') },
        });
      return route.fulfill({
        json: {
          job: illuminationJobFixture(body, 'job-illum-2', 'canceled', {
            message: 'Cancellation acknowledged.',
          }),
        },
      });
    });
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByRole('checkbox', { name: /0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.getByText('Job preparing', { exact: true })).toBeVisible();
    await expect(page.locator('.worker-error')).toContainText('Temporary polling failure');
    await expect(page.getByText('Job inference', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Job reconstructing', { exact: true })).toBeVisible({
      timeout: 10000,
    });
    await page.getByRole('button', { name: 'Cancel job' }).click();
    await expect(page.locator('.worker-error')).toContainText('cancellation is not confirmed');
    await expect(page.getByRole('button', { name: 'Cancel job' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel job' }).click();
    await expect(page.getByText('Cancellation requested; waiting for the worker')).toBeVisible();
    await expect(page.getByText('Job canceled')).toBeVisible({ timeout: 10000 });
    expect(body).toMatchObject({
      expectedSourceRevision: illuminationSourceRevision,
      expectedBoundaryRevision: illuminationBoundaryRevision,
      layout: 'LAYOUT_2_0',
      selectedScenes: [{ startMs: 0, endMs: 10000 }],
    });
  }
);

requirement(
  'ILLUM-006 @browser unpaired worker shows reason and prevents accidental submission',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'unpaired',
          canSubmit: false,
          reason: 'No worker is configured.',
        },
      })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.getByText('Worker: No worker is configured.')).toBeVisible();
    await expect(page.getByLabel('Local worker address')).toBeVisible();
    await expect(page.getByLabel('Short-lived bootstrap code')).toBeVisible();
    await expect(page.locator('.worker-setup')).toContainText(
      'not cryptographic proof or transport protection'
    );
    await expect(page.getByRole('button', { name: 'Analyze selected scenes' })).toBeDisabled();
    await page.getByRole('button', { name: 'Screen zones' }).click();
    await expect(page.getByText(/The preview is taken around/)).toBeVisible();
  }
);

requirement(
  'ILLUM-006 @browser definite stale-boundary rejection clears request and requires scene replanning',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({ json: { protocolVersion: 1, engineState: 'ready', canSubmit: true } })
    );
    let rejectedOnce = false;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) => {
      if (!rejectedOnce) return route.fulfill({ json: sceneCutsFixture() });
      return route.fulfill({
        json: {
          ...sceneCutsFixture(),
          updatedAt: '2026-12-10T18:01:00Z',
          cuts: [5],
          markers: [{ id: 'cut-5000', timeMs: 5000, kind: 'detected', label: '' }],
          boundaryRevision: 'c'.repeat(64),
        },
      });
    });
    const attempts: any[] = [];
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', (route) => {
      const body = route.request().postDataJSON();
      attempts.push(body);
      if (attempts.length === 1) {
        rejectedOnce = true;
        return route.fulfill({
          status: 409,
          json: { message: 'Scene boundaries changed; refresh and reselect scenes.' },
        });
      }
      return route.fulfill({
        json: { job: illuminationJobFixture(body, 'job-replanned-1', 'failed') },
      });
    });
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByRole('checkbox', { name: /Scene 1: 0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.locator('.worker-error')).toContainText('definitively rejected');
    await expect(
      page.getByRole('checkbox', { name: /Scene 1: 0:00:00\.000 – 0:00:05\.000/ })
    ).toBeVisible();
    await page.getByRole('checkbox', { name: /Scene 1: 0:00:00\.000 – 0:00:05\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.getByText('Job failed')).toBeVisible();
    expect(attempts).toHaveLength(2);
    expect(attempts[0].idempotencyKey).not.toBe(attempts[1].idempotencyKey);
    expect(attempts[1].expectedBoundaryRevision).toBe('c'.repeat(64));
    expect(attempts[1].selectedScenes).toEqual([{ startMs: 0, endMs: 5000 }]);
  }
);

requirement(
  'ILLUM-006 @browser saved job recovery and cancellation remain available with stale scenes',
  async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'openlightfx.scene-illumination.job.v1:m1',
        JSON.stringify({
          jobId: 'job-restore-1',
          trackId: 'clip-short',
          trackRevision: '2026-12-10T18:00:00.0000000Z',
          localTrackRevision: 'local-revision',
        })
      );
    });
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'offline',
          canSubmit: false,
          reason: 'Worker is offline.',
        },
      })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: { ...sceneCutsFixture(), status: 'stale' } })
    );
    const request = {
      itemId: 'm1',
      trackId: 'clip-short',
      trackRevision: '2026-12-10T18:00:00.0000000Z',
      expectedSourceRevision: illuminationSourceRevision,
      expectedBoundaryRevision: illuminationBoundaryRevision,
      layout: 'LAYOUT_2_0',
      intent: 'private',
      selectedScenes: [{ startMs: 0, endMs: 10000 }],
    };
    let statusReads = 0;
    await page.route('**/OpenLightFX/Studio/SceneIllumination/job-restore-1', (route) => {
      if (route.request().method() === 'DELETE')
        return route.fulfill({
          json: {
            job: illuminationJobFixture(request, 'job-restore-1', 'canceled', {
              cancellationAcknowledged: true,
            }),
          },
        });
      statusReads++;
      if (statusReads === 1)
        return route.fulfill({ status: 503, json: { message: 'Temporary restore failure.' } });
      return route.fulfill({
        json: { job: illuminationJobFixture(request, 'job-restore-1', 'queued') },
      });
    });
    await openEditor(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.getByText('Saved server job status is not loaded')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel saved job' })).toBeVisible();
    await page.getByRole('button', { name: 'Refresh job status' }).click();
    await expect(page.getByText('Job queued', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel job' }).click();
    await expect(page.getByText('Job canceled', { exact: true })).toBeVisible();
    expect(statusReads).toBe(2);
  }
);

requirement(
  'ILLUM-006 @browser the 100-scene job cap preserves selection and blocks oversized submission',
  async ({ page }) => {
    const cuts = Array.from({ length: 100 }, (_, index) => (index + 1) * 0.099);
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({ json: { protocolVersion: 1, engineState: 'ready', canSubmit: true } })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: { ...sceneCutsFixture(), cuts } })
    );
    let submissions = 0;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', (route) => {
      submissions++;
      return route.fulfill({
        status: 500,
        json: { message: 'Unexpected submit past the local cap.' },
      });
    });
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    const sceneChoices = page.locator('.scene-select input[type="checkbox"]');
    await expect(sceneChoices).toHaveCount(101);
    for (let index = 0; index < 101; index++) await sceneChoices.nth(index).check();
    await expect(page.getByText('101 selected · maximum 100 scenes per job.')).toBeVisible();
    await expect(
      page
        .locator('.worker-error')
        .filter({ hasText: 'Reduce this selection to 100 scenes or fewer' })
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Analyze selected scenes' })).toBeDisabled();
    expect(submissions).toBe(0);
    await sceneChoices.nth(100).uncheck();
    await expect(page.getByText('100 selected · maximum 100 scenes per job.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Analyze selected scenes' })).toBeEnabled();
  }
);

requirement(
  'ILLUM-006 @browser pairing confirms worker identity and revokes without exposing credentials',
  async ({ page }) => {
    await openEditor(page);
    let configured = false;
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: configured
          ? {
              protocolVersion: 1,
              engineState: 'ready',
              canSubmit: true,
              worker: {
                workerId: 'worker-uuid-1',
                name: 'Local LiMo',
                workerFingerprint: 'uuid-fingerprint-test',
                protocolVersion: '2',
                fingerprintNote: 'informational only',
              },
            }
          : {
              protocolVersion: 1,
              engineState: 'unpaired',
              canSubmit: false,
              reason: 'No optional LiMo worker is configured.',
            },
      })
    );
    await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) => {
      if (route.request().method() === 'DELETE') {
        configured = false;
        return route.fulfill({
          json: {
            configured: false,
            endpointConfigured: true,
            paired: false,
            pairingPending: false,
            workerRevoked: true,
          },
        });
      }
      return route.fulfill({
        json: {
          configured,
          endpointConfigured: configured,
          paired: configured,
          pairingPending: false,
          pairingExpired: false,
          pairingState: configured ? 'confirmed' : 'none',
          ...(configured
            ? {
                baseUrl: 'http://127.0.0.1:9201',
                worker: {
                  workerId: 'worker-uuid-1',
                  workerFingerprint: 'uuid-fingerprint-test',
                  protocolVersion: '2',
                },
              }
            : {}),
        },
      });
    });
    const pairBodies: unknown[] = [];
    let pairCalls = 0;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair', (route) => {
      pairBodies.push(route.request().postDataJSON());
      pairCalls++;
      return route.fulfill({
        json: {
          pairingId: pairCalls === 1 ? 'pair-cancel' : 'pair-123',
          workerId: 'worker-uuid-1',
          workerFingerprint: 'uuid-fingerprint-test',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      });
    });
    await page.route('**/OpenLightFX/Studio/Illumination/Pair/pair-cancel', (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({
            json: {
              pairingId: 'pair-cancel',
              canceled: true,
              workerRevoked: true,
              errorCode: '',
              message: 'Pending pairing was canceled and its worker credential revoked.',
            },
          })
        : route.fulfill({ status: 404 })
    );
    let confirmationBody: unknown;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair/pair-123/Confirm', (route) => {
      confirmationBody = route.request().postDataJSON();
      configured = true;
      return route.fulfill({
        json: {
          paired: true,
          workerId: 'worker-uuid-1',
          workerFingerprint: 'uuid-fingerprint-test',
        },
      });
    });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByLabel('Local worker address').fill('http://127.0.0.1:9201');
    await page.getByLabel('Short-lived bootstrap code').fill('ONE-TIME-9876');
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.getByText('Worker ID: worker-uuid-1')).toBeVisible();
    expect(
      await page.evaluate(() =>
        localStorage.getItem('openlightfx.scene-illumination.pending-pairing.v1')
      )
    ).not.toContain('ONE-TIME-9876');
    await page.getByRole('button', { name: 'Cancel pairing' }).click();
    await expect(
      page.getByText('Pending pairing was canceled and its worker credential revoked.')
    ).toBeVisible();
    await page.getByLabel('Short-lived bootstrap code').fill('ONE-TIME-9876');
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.getByText('Worker ID: worker-uuid-1')).toBeVisible();
    await expect(page.getByText(/not cryptographic proof or transport protection/)).toBeVisible();
    await page.getByRole('button', { name: 'Confirm this worker' }).click();
    await expect(page.getByText(/Worker identity worker-uuid-1 was confirmed/)).toBeVisible();
    expect(pairBodies).toEqual([
      { baseUrl: 'http://127.0.0.1:9201', bootstrapCode: 'ONE-TIME-9876' },
      { baseUrl: 'http://127.0.0.1:9201', bootstrapCode: 'ONE-TIME-9876' },
    ]);
    expect(confirmationBody).toEqual({
      workerId: 'worker-uuid-1',
      workerFingerprint: 'uuid-fingerprint-test',
    });
    await expect(page.getByLabel('Short-lived bootstrap code')).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        localStorage.getItem('openlightfx.scene-illumination.pending-pairing.v1')
      )
    ).toBeNull();
    await expect(page.getByText('Worker: Worker is ready.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Revoke worker connection…' }).click();
    await page.getByRole('button', { name: 'Yes, revoke worker' }).click();
    await expect(
      page.getByText('The plugin reports that the worker pairing was revoked.')
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pair optional worker' })).toBeVisible();
  }
);

requirement(
  'ILLUM-006 @browser local forget warns across restart and replacement pairing that the old worker remains authorized',
  async ({ page }) => {
    await openEditor(page);
    const warning =
      'The old worker may still accept its credential; delayed confirmation may still activate it, and already-submitted work may continue. Local forget does not fence worker requests. Secure or retire that worker.';
    let localForgotten = false;
    let replacementPaired = false;
    await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) => {
      if (route.request().method() === 'DELETE')
        return route.fulfill({
          status: 409,
          json: {
            message: 'Old worker identity is no longer reachable; revocation was not confirmed.',
          },
        });
      if (replacementPaired)
        return route.fulfill({
          json: {
            configured: true,
            endpointConfigured: true,
            paired: true,
            pairingPending: false,
            pairingState: 'confirmed',
            pairingLifecycleState: 'paired',
            localPairingForgotten: true,
            workerRevocationUnconfirmed: true,
            workerRevocationWarning: warning,
            errorCode: 'worker_revocation_unconfirmed',
            worker: {
              workerId: 'replacement-worker',
              workerFingerprint: 'replacement-fingerprint',
              protocolVersion: '2',
            },
          },
        });
      if (localForgotten)
        return route.fulfill({
          json: {
            configured: false,
            endpointConfigured: false,
            paired: false,
            pairingPending: false,
            pairingState: '',
            pairingLifecycleState: 'none',
            localPairingForgotten: true,
            workerRevocationUnconfirmed: true,
            workerRevocationWarning: warning,
            errorCode: 'worker_revocation_unconfirmed',
            workerRevoked: false,
          },
        });
      return route.fulfill({
        json: {
          configured: true,
          endpointConfigured: true,
          paired: true,
          pairingPending: false,
          pairingState: 'confirmed',
          pairingLifecycleState: 'paired',
          worker: {
            workerId: 'old-worker',
            workerFingerprint: 'old-worker-fingerprint',
            protocolVersion: '2',
          },
        },
      });
    });
    let forgetBody: unknown;
    await page.route('**/OpenLightFX/Studio/Illumination/Worker/Forget', (route) => {
      forgetBody = route.request().postDataJSON();
      localForgotten = true;
      return route.fulfill({
        json: {
          configured: false,
          endpointConfigured: false,
          paired: false,
          pairingPending: false,
          pairingState: '',
          pairingLifecycleState: 'none',
          errorCode: 'worker_revocation_unconfirmed',
          bootstrapCodeAvailable: false,
          localPairingForgotten: true,
          workerRevocationUnconfirmed: true,
          workerRevocationWarning: warning,
          workerRevoked: false,
          message: warning,
        },
      });
    });
    await page.route('**/OpenLightFX/Studio/Illumination/Pair', (route) =>
      route.fulfill({
        json: {
          pairingId: 'replacement-pair',
          workerId: 'replacement-worker',
          workerFingerprint: 'replacement-fingerprint',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          fingerprintNote: 'UUID-derived hint only.',
        },
      })
    );
    await page.route(
      '**/OpenLightFX/Studio/Illumination/Pair/replacement-pair/Confirm',
      (route) => {
        replacementPaired = true;
        return route.fulfill({
          json: {
            paired: true,
            workerId: 'replacement-worker',
            workerFingerprint: 'replacement-fingerprint',
          },
        });
      }
    );
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: replacementPaired ? 'ready' : 'unpaired',
          canSubmit: replacementPaired,
          reason: replacementPaired ? 'Worker is ready.' : 'No worker is paired.',
          ...(replacementPaired
            ? {
                worker: {
                  workerId: 'replacement-worker',
                  name: 'Replacement worker',
                  workerFingerprint: 'replacement-fingerprint',
                  protocolVersion: '2',
                },
              }
            : {}),
        },
      })
    );
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.getByText('Worker registered at the configured local address')).toBeVisible();
    await page.getByRole('button', { name: 'Revoke worker connection…' }).click();
    await page.getByRole('button', { name: 'Yes, revoke worker' }).click();
    await expect(page.locator('.worker-error')).toContainText('revocation was not confirmed');
    await page.getByRole('button', { name: 'Forget local pairing…' }).click();
    await expect(page.locator('.worker-error[role="alert"]').last()).toContainText(
      'old worker may still accept it'
    );
    await page.getByRole('button', { name: 'Keep local pairing' }).click();
    await expect(page.getByRole('button', { name: 'Forget local pairing…' })).toBeVisible();
    expect(forgetBody).toBeUndefined();
    await page.getByRole('button', { name: 'Forget local pairing…' }).click();
    await page.getByRole('button', { name: 'Forget locally (no remote revoke)' }).click();
    await expect(page.locator('.worker-error[role="alert"]').first()).toContainText(
      'already-submitted work may continue'
    );
    await expect(page.getByRole('button', { name: 'Pair optional worker' })).toBeVisible();
    await page.getByLabel('Local worker address').fill('http://127.0.0.1:9201');
    await page.getByLabel('Short-lived bootstrap code').fill('REPLACEMENT-CODE');
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.getByText('Worker ID: replacement-worker')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm this worker' }).click();
    const workerSetup = page.getByRole('region', { name: 'Optional worker setup' });
    const revocationWarning = workerSetup.getByRole('alert').first();
    await expect(revocationWarning).toContainText('Warning: worker revocation is unconfirmed.');
    await expect(revocationWarning).toContainText('already-submitted work may continue');
    await expect(revocationWarning).toHaveCSS('color', 'rgb(255, 150, 150)');
    await expect(revocationWarning).toHaveCSS('border-left-color', 'rgb(255, 150, 150)');
    await workerSetup.scrollIntoViewIfNeeded();
    const warningBounds = await revocationWarning.boundingBox();
    const viewport = page.viewportSize();
    expect(warningBounds).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect(warningBounds!.x).toBeGreaterThanOrEqual(0);
    expect(warningBounds!.y).toBeGreaterThanOrEqual(0);
    expect(warningBounds!.x + warningBounds!.width).toBeLessThanOrEqual(viewport!.width);
    expect(warningBounds!.y + warningBounds!.height).toBeLessThanOrEqual(viewport!.height);
    await expect(workerSetup).toHaveScreenshot('illumination-worker-revocation-warning.png');
    expect(
      await page.evaluate(() =>
        localStorage.getItem('openlightfx.scene-illumination.unconfirmed-worker-revocation.v1')
      )
    ).toBe('unconfirmed');
    await page.reload();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.locator('.worker-error[role="alert"]').first()).toContainText(
      'already-submitted work may continue'
    );
    expect(forgetBody).toEqual({ confirm: true });
    await expect(
      page.getByText('The plugin reports that the worker pairing was revoked.')
    ).toHaveCount(0);
  }
);

requirement(
  'ILLUM-006 @browser worker loss during pending pairing exposes deliberate local-forget recovery',
  async ({ page }) => {
    await openEditor(page);
    let pending = false;
    await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) =>
      route.fulfill({
        json: pending
          ? {
              configured: false,
              endpointConfigured: true,
              paired: false,
              pairingPending: true,
              pairingId: 'lost-worker-pair',
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              pairingState: 'pending',
              pairingLifecycleState: 'pending',
              worker: {
                workerId: 'lost-worker',
                workerFingerprint: 'lost-worker-hint',
                protocolVersion: '2',
              },
            }
          : {
              configured: false,
              endpointConfigured: false,
              paired: false,
              pairingPending: false,
              pairingState: 'none',
            },
      })
    );
    await page.route('**/OpenLightFX/Studio/Illumination/Pair', (route) => {
      pending = true;
      return route.fulfill({
        json: {
          pairingId: 'lost-worker-pair',
          workerId: 'lost-worker',
          workerFingerprint: 'lost-worker-hint',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          fingerprintNote: 'Comparison hint only.',
        },
      });
    });
    await page.route('**/OpenLightFX/Studio/Illumination/Pair/lost-worker-pair', (route) =>
      route.fulfill({
        status: 409,
        json: {
          canceled: false,
          workerRevoked: false,
          errorCode: 'worker_unreachable',
          message: 'The worker was lost and cancellation could not be confirmed.',
        },
      })
    );
    let forgetBody: unknown;
    await page.route('**/OpenLightFX/Studio/Illumination/Worker/Forget', (route) => {
      forgetBody = route.request().postDataJSON();
      pending = false;
      return route.fulfill({
        json: {
          configured: false,
          endpointConfigured: false,
          paired: false,
          pairingPending: false,
          localPairingForgotten: true,
          workerRevocationUnconfirmed: true,
          workerRevocationWarning:
            'The old worker may still accept its credential; delayed confirmation may still activate it, and already-submitted work may continue.',
          workerRevoked: false,
          errorCode: 'worker_revocation_unconfirmed',
        },
      });
    });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByLabel('Local worker address').fill('http://127.0.0.1:9201');
    await page.getByLabel('Short-lived bootstrap code').fill('ONE-TIME-LOST-WORKER');
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.getByText('Worker ID: lost-worker')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel pairing' }).click();
    await expect(page.getByRole('button', { name: 'Forget local pairing…' })).toBeVisible();
    await page.getByRole('button', { name: 'Forget local pairing…' }).click();
    await expect(page.locator('.worker-error[role="alert"]').last()).toContainText(
      'does NOT revoke the credential at the worker'
    );
    await page.getByRole('button', { name: 'Forget locally (no remote revoke)' }).click();
    await expect(page.getByText(/already-submitted work may continue/)).toBeVisible();
    expect(forgetBody).toEqual({ confirm: true });
  }
);

requirement(
  'ILLUM-006 @browser pending worker identity is recovered after restart and cancel reconciliation stays honest',
  async ({ page }) => {
    await openEditor(page);
    let pending = true;
    await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({
          json: pending
            ? {
                configured: false,
                endpointConfigured: true,
                paired: false,
                pairingPending: true,
                pairingId: 'recovered-pair',
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                pairingExpired: false,
                pairingState: 'pending',
                worker: {
                  workerId: 'recovered-worker',
                  workerFingerprint: 'uuid-derived-hint',
                  protocolVersion: '2',
                },
              }
            : {
                configured: true,
                endpointConfigured: true,
                paired: true,
                pairingPending: false,
                pairingExpired: false,
                pairingState: 'confirmed',
                worker: {
                  workerId: 'recovered-worker',
                  workerFingerprint: 'uuid-derived-hint',
                  protocolVersion: '2',
                },
              },
        });
      return route.fulfill({
        json: {
          configured: false,
          endpointConfigured: true,
          paired: false,
          pairingPending: false,
          workerRevoked: true,
        },
      });
    });
    let confirmationBody: unknown;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair/recovered-pair/Confirm', (route) => {
      confirmationBody = route.request().postDataJSON();
      pending = false;
      return route.fulfill({
        json: {
          paired: true,
          workerId: 'recovered-worker',
          workerFingerprint: 'uuid-derived-hint',
        },
      });
    });
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'ready',
          canSubmit: true,
          worker: {
            workerId: 'recovered-worker',
            workerFingerprint: 'uuid-derived-hint',
            protocolVersion: '2',
            name: 'Recovered worker',
            fingerprintNote: 'informational only',
          },
        },
      })
    );
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.getByText('Worker ID: recovered-worker')).toBeVisible();
    await expect(page.getByLabel('Short-lived bootstrap code')).toHaveCount(0);
    await page.getByRole('button', { name: 'Confirm this worker' }).click();
    await expect(page.getByText(/Worker identity recovered-worker was confirmed/)).toBeVisible();
    expect(confirmationBody).toEqual({
      workerId: 'recovered-worker',
      workerFingerprint: 'uuid-derived-hint',
    });
  }
);

requirement(
  'ILLUM-006 @browser pending cancellation keeps unresolved credential state and retries reconciliation',
  async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByLabel('Local worker address').fill('http://127.0.0.1:9201');
    await page.getByLabel('Short-lived bootstrap code').fill('ONE-TIME-RECONCILE');
    await page.route('**/OpenLightFX/Studio/Illumination/Pair', (route) =>
      route.fulfill({
        json: {
          pairingId: 'retry-cancel-pair',
          workerId: 'retry-worker',
          workerFingerprint: 'retry-fingerprint',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      })
    );
    let cancelAttempt = 0;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair/retry-cancel-pair', (route) => {
      cancelAttempt++;
      return route.fulfill({
        json: {
          pairingId: 'retry-cancel-pair',
          canceled: cancelAttempt > 1,
          workerRevoked: cancelAttempt > 1,
          errorCode: '',
          message:
            cancelAttempt === 1
              ? 'Worker-side revocation is unavailable; pending credential retained for retry.'
              : 'Pending pairing canceled and worker credential revoked.',
        },
      });
    });
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.getByText('Worker ID: retry-worker')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel pairing' }).click();
    await expect(page.locator('.worker-error')).toContainText(
      'pending credential retained for retry'
    );
    await expect(page.getByText('Worker ID: retry-worker')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel pairing' }).click();
    await expect(
      page.getByText('Pending pairing canceled and worker credential revoked.')
    ).toBeVisible();
    await expect(page.getByLabel('Short-lived bootstrap code')).toBeVisible();
    expect(cancelAttempt).toBe(2);
  }
);

requirement(
  'ILLUM-006 @browser retries the same durable pairing reservation when identity persistence lagged',
  async ({ page }) => {
    await openEditor(page);
    let identityPersisted = false;
    let paired = false;
    await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) => {
      if (paired)
        return route.fulfill({
          json: {
            configured: true,
            endpointConfigured: true,
            paired: true,
            pairingPending: false,
            pairingState: 'confirmed',
            pairingLifecycleState: 'paired',
            worker: {
              workerId: 'reservation-worker',
              workerFingerprint: 'reservation-fingerprint',
              protocolVersion: '2',
            },
          },
        });
      if (identityPersisted)
        return route.fulfill({
          json: {
            configured: false,
            endpointConfigured: true,
            paired: false,
            pairingPending: true,
            pairingId: 'same-reservation-id',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            pairingState: 'pending',
            pairingLifecycleState: 'pending',
            baseUrl: 'http://127.0.0.1:9201',
            worker: {
              workerId: 'reservation-worker',
              workerFingerprint: 'reservation-fingerprint',
              protocolVersion: '2',
            },
          },
        });
      return route.fulfill({
        json: {
          configured: false,
          endpointConfigured: true,
          paired: false,
          pairingPending: true,
          pairingId: 'same-reservation-id',
          pairingState: '',
          pairingLifecycleState: 'pending',
          baseUrl: 'http://127.0.0.1:9201',
        },
      });
    });
    let pairBody: unknown;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair', (route) => {
      pairBody = route.request().postDataJSON();
      identityPersisted = true;
      return route.fulfill({
        json: {
          pairingId: 'same-reservation-id',
          workerId: 'reservation-worker',
          workerFingerprint: 'reservation-fingerprint',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      });
    });
    let confirmBody: unknown;
    await page.route(
      '**/OpenLightFX/Studio/Illumination/Pair/same-reservation-id/Confirm',
      (route) => {
        confirmBody = route.request().postDataJSON();
        paired = true;
        return route.fulfill({
          json: {
            paired: true,
            workerId: 'reservation-worker',
            workerFingerprint: 'reservation-fingerprint',
          },
        });
      }
    );
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'unpaired',
          canSubmit: false,
          reason: 'Worker is initializing.',
        },
      })
    );
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(
      page.getByText('durable pairing reservation before recording a worker identity')
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Retry same pairing reservation' })
    ).toBeVisible();
    await page
      .getByLabel('Current short-lived bootstrap code from this same worker')
      .fill('SAME-BOOTSTRAP-CODE');
    await page.getByRole('button', { name: 'Retry same pairing reservation' }).click();
    await expect(page.getByText('Worker ID: reservation-worker')).toBeVisible();
    expect(pairBody).toEqual({
      baseUrl: 'http://127.0.0.1:9201',
      bootstrapCode: 'SAME-BOOTSTRAP-CODE',
    });
    expect(JSON.stringify(pairBody)).not.toContain('credential');
    await page.getByRole('button', { name: 'Confirm this worker' }).click();
    await expect(page.getByText(/Worker identity reservation-worker was confirmed/)).toBeVisible();
    expect(confirmBody).toEqual({
      workerId: 'reservation-worker',
      workerFingerprint: 'reservation-fingerprint',
    });
    expect(
      await page.evaluate(() =>
        localStorage.getItem('openlightfx.scene-illumination.pending-pairing.v1')
      )
    ).toBeNull();
  }
);

requirement(
  'ILLUM-006 @browser reuses plugin-protected bootstrap proof without exposing it in Studio',
  async ({ page }) => {
    await openEditor(page);
    await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) =>
      route.fulfill({
        json: {
          configured: false,
          endpointConfigured: true,
          paired: false,
          pairingPending: true,
          pairingId: 'protected-code-reservation',
          pairingState: '',
          pairingLifecycleState: 'pending',
          bootstrapCodeAvailable: true,
          baseUrl: 'http://127.0.0.1:9201',
        },
      })
    );
    let pairBody: unknown;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair', (route) => {
      pairBody = route.request().postDataJSON();
      return route.fulfill({
        json: {
          pairingId: 'protected-code-reservation',
          workerId: 'protected-code-worker',
          workerFingerprint: 'protected-code-fingerprint',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      });
    });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(
      page.getByText('The plugin has a protected copy of the pending bootstrap code.')
    ).toBeVisible();
    await expect(
      page.getByLabel('Current short-lived bootstrap code from this same worker')
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Retry same pairing reservation' }).click();
    await expect(page.getByText('Worker ID: protected-code-worker')).toBeVisible();
    expect(pairBody).toEqual({ baseUrl: 'http://127.0.0.1:9201', bootstrapCode: '' });
    expect(JSON.stringify(pairBody)).not.toContain('credential');
  }
);

requirement(
  'ILLUM-006 @browser cancellation asks for the current bootstrap code only when backend proof requires it',
  async ({ page }) => {
    await openEditor(page);
    let pending = true;
    await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) =>
      route.fulfill({
        json: pending
          ? {
              configured: false,
              endpointConfigured: true,
              paired: false,
              pairingPending: true,
              pairingId: 'cancel-proof-pair',
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              pairingExpired: false,
              pairingState: 'pending',
              pairingLifecycleState: 'pending',
              baseUrl: 'http://127.0.0.1:9201',
              worker: {
                workerId: 'cancel-proof-worker',
                workerFingerprint: 'cancel-proof-fingerprint',
                protocolVersion: '2',
              },
            }
          : {
              configured: false,
              endpointConfigured: true,
              paired: false,
              pairingPending: false,
              pairingState: '',
              pairingLifecycleState: 'none',
              workerRevoked: true,
            },
      })
    );
    await page.route('**/OpenLightFX/Studio/Illumination/Pair/cancel-proof-pair', (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({
            json: {
              pairingId: 'cancel-proof-pair',
              canceled: false,
              workerRevoked: false,
              errorCode: 'bootstrap_proof_required',
              message:
                'The worker has not recorded this request and requires the current bootstrap code.',
            },
          })
        : route.fulfill({ status: 404 })
    );
    const cancelBodies: unknown[] = [];
    let cancelAttempts = 0;
    await page.route(
      '**/OpenLightFX/Studio/Illumination/Pair/cancel-proof-pair/Cancel',
      (route) => {
        cancelBodies.push(route.request().postDataJSON());
        cancelAttempts++;
        if (cancelAttempts === 1)
          return route.fulfill({
            json: {
              pairingId: 'cancel-proof-pair',
              canceled: false,
              workerRevoked: false,
              errorCode: 'bootstrap_proof_expired',
              message: 'The current worker bootstrap proof has expired; re-enter a refreshed code.',
            },
          });
        pending = false;
        return route.fulfill({
          json: {
            pairingId: 'cancel-proof-pair',
            canceled: true,
            workerRevoked: true,
            errorCode: '',
            message: 'Worker confirmed cancellation of this exact pairing request.',
          },
        });
      }
    );
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.getByText('Worker ID: cancel-proof-worker')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel pairing' }).click();
    await expect(page.getByLabel('Current short-lived worker bootstrap code')).toBeVisible();
    await page
      .getByLabel('Current short-lived worker bootstrap code')
      .fill('CURRENT-BOOTSTRAP-CODE');
    expect(
      await page.evaluate(() =>
        localStorage.getItem('openlightfx.scene-illumination.pending-pairing.v1')
      )
    ).not.toContain('CURRENT-BOOTSTRAP-CODE');
    await page.getByRole('button', { name: 'Retry cancellation with current code' }).click();
    await expect(page.locator('.worker-error')).toContainText('bootstrap proof has expired');
    await expect(page.getByLabel('Current short-lived worker bootstrap code')).toHaveValue('');
    await page
      .getByLabel('Current short-lived worker bootstrap code')
      .fill('REFRESHED-BOOTSTRAP-CODE');
    expect(
      await page.evaluate(() =>
        localStorage.getItem('openlightfx.scene-illumination.pending-pairing.v1')
      )
    ).not.toContain('REFRESHED-BOOTSTRAP-CODE');
    await page.getByRole('button', { name: 'Retry cancellation with current code' }).click();
    await expect(
      page.getByText('Worker confirmed cancellation of this exact pairing request.')
    ).toBeVisible();
    expect(cancelBodies).toEqual([
      { bootstrapCode: 'CURRENT-BOOTSTRAP-CODE' },
      { bootstrapCode: 'REFRESHED-BOOTSTRAP-CODE' },
    ]);
    expect(
      await page.evaluate(() =>
        localStorage.getItem('openlightfx.scene-illumination.pending-pairing.v1')
      )
    ).toBeNull();
  }
);

requirement(
  'ILLUM-006 @browser durable pairing and lost confirmation responses reconcile by exact worker identity',
  async ({ page }) => {
    await openEditor(page);
    let pending = false;
    let paired = false;
    await page.route('**/OpenLightFX/Studio/Illumination/Worker', (route) => {
      const worker = {
        workerId: 'durable-worker',
        workerFingerprint: 'uuid-derived-fingerprint-hint',
        protocolVersion: '2',
      };
      if (paired)
        return route.fulfill({
          json: {
            configured: true,
            endpointConfigured: true,
            paired: true,
            pairingPending: false,
            pairingState: 'confirmed',
            worker,
          },
        });
      if (pending)
        return route.fulfill({
          json: {
            configured: false,
            endpointConfigured: true,
            paired: false,
            pairingPending: true,
            pairingId: 'durable-pair',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            pairingExpired: false,
            pairingState: 'pending',
            worker,
          },
        });
      return route.fulfill({
        json: {
          configured: false,
          endpointConfigured: false,
          paired: false,
          pairingPending: false,
          pairingExpired: false,
          pairingState: 'none',
        },
      });
    });
    let pairBody: unknown;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair', async (route) => {
      pairBody = route.request().postDataJSON();
      pending = true;
      await route.abort('failed');
    });
    let confirmBody: unknown;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair/durable-pair/Confirm', (route) => {
      confirmBody = route.request().postDataJSON();
      paired = true;
      pending = false;
      return route.fulfill({ status: 503, json: { message: 'Confirmation response was lost.' } });
    });
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({ json: { protocolVersion: 1, engineState: 'ready', canSubmit: true } })
    );
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByLabel('Local worker address').fill('http://127.0.0.1:9201');
    await page.getByLabel('Short-lived bootstrap code').fill('ONE-TIME-DURABLE');
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.getByText('Worker ID: durable-worker')).toBeVisible();
    await expect(page.locator('.worker-error')).toContainText('durable pending identity');
    expect(pairBody).toEqual({
      baseUrl: 'http://127.0.0.1:9201',
      bootstrapCode: 'ONE-TIME-DURABLE',
    });
    await page.getByRole('button', { name: 'Confirm this worker' }).click();
    await expect(
      page.getByText(/lost confirmation response was reconciled by exact identity/)
    ).toBeVisible();
    expect(confirmBody).toEqual({
      workerId: 'durable-worker',
      workerFingerprint: 'uuid-derived-fingerprint-hint',
    });
    await expect(page.getByLabel('Short-lived bootstrap code')).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        localStorage.getItem('openlightfx.scene-illumination.pending-pairing.v1')
      )
    ).toBeNull();
  }
);

requirement(
  'ILLUM-006 @browser unavailable and expired pairing challenges never claim success',
  async ({ page }) => {
    await openEditor(page);
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'unpaired',
          canSubmit: false,
          reason: 'Pairing unavailable in this plugin.',
        },
      })
    );
    let attempt = 0;
    await page.route('**/OpenLightFX/Studio/Illumination/Pair/expired-pair', (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({
            json: {
              pairingId: 'expired-pair',
              canceled: true,
              workerRevoked: false,
              errorCode: '',
              message:
                'Expired pending pairing canceled locally; worker-side revocation was not confirmed.',
            },
          })
        : route.fulfill({ status: 404 })
    );
    await page.route('**/OpenLightFX/Studio/Illumination/Pair', (route) => {
      attempt++;
      if (attempt === 1)
        return route.fulfill({ status: 404, json: { message: 'Pairing API not installed.' } });
      return route.fulfill({
        json: {
          pairingId: 'expired-pair',
          workerId: 'worker-expired',
          workerFingerprint: 'uuid-fingerprint-expired',
          expiresAt: new Date(Date.now() + 1200).toISOString(),
        },
      });
    });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByLabel('Local worker address').fill('https://192.0.2.10:9201');
    await page.getByLabel('Short-lived bootstrap code').fill('ONE-TIME-EXPIRED');
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.locator('.worker-error')).toContainText('loopback worker URL');
    expect(attempt).toBe(0);
    await page.getByLabel('Local worker address').fill('http://127.0.0.1:9201');
    await page.getByLabel('Short-lived bootstrap code').fill('ONE-TIME-EXPIRED');
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.locator('.worker-error')).toContainText('Pairing API not installed');
    await page.getByLabel('Short-lived bootstrap code').fill('ONE-TIME-EXPIRED');
    await page.getByRole('button', { name: 'Pair optional worker' }).click();
    await expect(page.getByText('Worker ID: worker-expired')).toBeVisible();
    await expect(page.getByText(/This challenge has expired/)).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole('button', { name: 'Confirm this worker' })).toBeDisabled();
    await page.getByRole('button', { name: 'Cancel pairing' }).click();
    await expect(
      page.getByText(
        'Expired pending pairing canceled locally; worker-side revocation was not confirmed.'
      )
    ).toBeVisible();
  }
);

requirement(
  'ILLUM-006 @browser modal focus trap skips disabled actions when scenes are unselected',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({ json: { protocolVersion: 1, engineState: 'ready', canSubmit: true } })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await expect(page.getByRole('button', { name: 'Analyze selected scenes' })).toBeDisabled();
    await page.getByRole('button', { name: 'Close', exact: true }).focus();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeFocused();
  }
);

requirement(
  'ILLUM-006 @browser merged result applies multiple evidence windows inside one selected scene',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({ json: { protocolVersion: 1, engineState: 'ready', canSubmit: true } })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    let body: any;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', (route) => {
      body = route.request().postDataJSON();
      return route.fulfill({
        json: {
          job: illuminationJobFixture(body, 'job-multiple-windows', 'completed', {
            resultAvailable: true,
          }),
        },
      });
    });
    await page.route(
      '**/OpenLightFX/Studio/SceneIllumination/job-multiple-windows/Result',
      (route) => {
        const first = reviewDraftFixture(body, {
          supportRanges: [{ startMs: 1000, endMs: 1500, reason: 'first evidence window' }],
          keyframes: [
            {
              id: 'window-one-cue',
              channelId: 'left',
              timestampMs: 1100,
              r: 220,
              g: 90,
              b: 30,
              brightness: 80,
              transitionMs: 0,
              powerOn: true,
            },
          ],
        });
        first.resultRevision = 'evidence-window-one';
        const second = reviewDraftFixture(body, {
          supportRanges: [{ startMs: 4000, endMs: 4500, reason: 'second evidence window' }],
          keyframes: [
            {
              id: 'window-two-cue',
              channelId: 'left',
              timestampMs: 4100,
              r: 30,
              g: 120,
              b: 220,
              brightness: 75,
              transitionMs: 0,
              powerOn: true,
            },
          ],
        });
        second.resultRevision = 'evidence-window-two';
        return route.fulfill({
          json: reviewResultFixture(body, [first, second], {
            jobId: 'job-multiple-windows',
            supportedRangesMs: [
              { startMs: 1000, endMs: 1500, reason: 'first evidence window' },
              { startMs: 4000, endMs: 4500, reason: 'second evidence window' },
            ],
            unresolvedRanges: [
              { startMs: 0, endMs: 1000, reason: 'before evidence' },
              { startMs: 1500, endMs: 4000, reason: 'between windows' },
              { startMs: 4500, endMs: 10000, reason: 'after evidence' },
            ],
          }),
        });
      }
    );
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByRole('checkbox', { name: /0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(
      page.getByText('2 validated evidence window(s); task drafts are not applied independently')
    ).toBeVisible();
    await expect(page.locator('.review-card')).toContainText('2 merged keyframes');
    await page
      .getByRole('checkbox', { name: /explicitly allow applying only worker-supported intervals/ })
      .check();
    await page.getByRole('button', { name: 'Apply as one undoable edit' }).click();
    await expect(
      page.getByRole('button', { name: /Left timeline lane, 4 keyframes/ })
    ).toBeVisible();
    await expect(page.getByText(/Applied 4 bounded keyframe/)).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(
      page.getByRole('button', { name: /Left timeline lane, 0 keyframes/ })
    ).toBeVisible();
  }
);

requirement(
  'ILLUM-006 @browser reviewed partial result preserves manual collision and applies as one undoable edit',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'ready',
          canSubmit: true,
          profiles: ['selected-scene'],
        },
      })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    let body: any;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', (route) => {
      body = route.request().postDataJSON();
      return route.fulfill({
        json: {
          job: illuminationJobFixture(body, 'job-apply-1', 'completed', { resultAvailable: true }),
        },
      });
    });
    await page.route(
      '**/OpenLightFX/Studio/SceneIllumination/job-apply-1/Result',
      async (route) => {
        const ariaLabel = await page
          .getByRole('button', { name: /Left keyframe at/ })
          .getAttribute('aria-label');
        const match = ariaLabel?.match(/at (\d+):(\d{2}):(\d{2})\.(\d{3})$/);
        expect(match).toBeTruthy();
        const manualMs =
          ((Number(match![1]) * 60 + Number(match![2])) * 60 + Number(match![3])) * 1000 +
          Number(match![4]);
        const frame = (id: string, channelId: string, timestampMs: number) => ({
          id,
          channelId,
          timestampMs,
          r: 230,
          g: 100,
          b: 40,
          brightness: 70,
          transitionMs: 0,
          powerOn: true,
        });
        const draft = reviewDraftFixture(body, {
          partial: true,
          keyframes: [
            frame('collide-manual', 'left', manualMs),
            frame('new-right', 'right', manualMs + 500),
          ],
        });
        return route.fulfill({
          json: reviewResultFixture(body, [draft], { jobId: 'job-apply-1' }),
        });
      }
    );
    await openEditor(page);
    await addKeyframe(page);
    await saveTrackForSceneTest(page);
    const manualKey = page.getByRole('button', { name: /Left keyframe at/ });
    await expect(manualKey).toBeVisible();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByRole('checkbox', { name: /0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.getByRole('heading', { name: 'Review selected-scene result' })).toBeVisible();
    await expect(page.locator('.review-card')).toContainText(
      '1 collision(s) and 0 unsafe interval(s) skipped'
    );
    await expect(page.getByRole('button', { name: 'Apply as one undoable edit' })).toBeDisabled();
    await page
      .getByRole('checkbox', { name: /explicitly allow applying only worker-supported intervals/ })
      .check();
    await page.getByRole('button', { name: 'Apply as one undoable edit' }).click();
    await expect(
      page.getByRole('button', { name: /Right timeline lane, 2 keyframes/ })
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Applied · Undo is available/ })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(
      page.getByRole('button', { name: /Right timeline lane, 0 keyframes/ })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Left timeline lane, 1 keyframes/ })
    ).toBeVisible();
  }
);

requirement(
  'ILLUM-006 @browser server-authorized one-millisecond partial sample still has no safe merge',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({ json: { protocolVersion: 1, engineState: 'ready', canSubmit: true } })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    let body: any;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', (route) => {
      body = route.request().postDataJSON();
      return route.fulfill({
        json: {
          job: illuminationJobFixture(body, 'job-plugin-draft', 'completed', {
            resultAvailable: true,
          }),
        },
      });
    });
    await page.route('**/OpenLightFX/Studio/SceneIllumination/job-plugin-draft/Result', (route) => {
      const draft = reviewDraftFixture(body, {
        reviewOnly: true,
        supportRanges: [{ startMs: 3000, endMs: 3001, reason: 'single observed worker timestamp' }],
        unresolvedRanges: [
          { startMs: 0, endMs: 3000, reason: 'no observation before sample' },
          { startMs: 3001, endMs: 10000, reason: 'no temporal support after sample' },
        ],
        keyframes: [
          {
            id: 'one-sample',
            channelId: 'left',
            timestampMs: 3000,
            r: 220,
            g: 90,
            b: 30,
            brightness: 70,
            transitionMs: 0,
            powerOn: true,
          },
        ],
      });
      return route.fulfill({
        json: reviewResultFixture(body, [draft], {
          jobId: 'job-plugin-draft',
          applyEligible: true,
          reviewState: 'ready_partial',
          message:
            'Validated scene evidence is ready for review. Partial coverage is not actionable until Studio explicitly opts into supported ranges.',
        }),
      });
    });
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByRole('checkbox', { name: /0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.getByRole('heading', { name: 'Review selected-scene result' })).toBeVisible();
    await expect(
      page.getByText(
        /Partial coverage is not actionable until Studio explicitly opts into supported ranges/
      )
    ).toBeVisible();
    await expect(
      page.getByText(/No supported interval can be applied without changing playback/)
    ).toBeVisible();
    await expect(
      page.getByText(/authorized, but no supported interval can be applied/)
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply as one undoable edit' })).toHaveCount(0);
    await page
      .getByRole('checkbox', { name: /explicitly allow applying only worker-supported intervals/ })
      .check();
    await expect(page.getByRole('button', { name: 'Apply as one undoable edit' })).toHaveCount(0);
    await expect(page.locator('.diamond')).toHaveCount(0);
  }
);

requirement(
  'ILLUM-006 @browser malformed review data and stale source revisions never create keyframes',
  async ({ page }) => {
    await page.route('**/OpenLightFX/Studio/Illumination/Capabilities', (route) =>
      route.fulfill({
        json: {
          protocolVersion: 1,
          engineState: 'ready',
          canSubmit: true,
          profiles: ['selected-scene'],
        },
      })
    );
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneCuts', (route) =>
      route.fulfill({ json: sceneCutsFixture() })
    );
    let body: any;
    let submissions = 0;
    await page.route('**/OpenLightFX/Studio/Items/m1/SceneIllumination', (route) => {
      body = route.request().postDataJSON();
      submissions++;
      const id = submissions === 1 ? 'job-malformed-1' : 'job-stale-1';
      return route.fulfill({
        json: { job: illuminationJobFixture(body, id, 'completed', { resultAvailable: true }) },
      });
    });
    await page.route('**/OpenLightFX/Studio/SceneIllumination/job-malformed-1/Result', (route) =>
      route.fulfill({
        json: {
          jobId: 'job-malformed-1',
          available: true,
          errorCode: '',
          message: 'Malformed controlled fixture.',
          scenes: [{ reviewState: 'review-only' }],
        },
      })
    );
    await page.route('**/OpenLightFX/Studio/SceneIllumination/job-stale-1/Result', (route) => {
      const draft = reviewDraftFixture(body, {
        sourceRevision: 'c'.repeat(64),
        keyframes: [
          {
            id: 'stale-key',
            channelId: 'left',
            timestampMs: 2000,
            r: 255,
            g: 0,
            b: 0,
            brightness: 80,
            transitionMs: 0,
            powerOn: true,
          },
        ],
      });
      return route.fulfill({
        json: reviewResultFixture(body, [draft], {
          jobId: 'job-stale-1',
          message: 'Stale controlled result.',
        }),
      });
    });
    await openEditor(page);
    await saveTrackForSceneTest(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Pre-fill track/ }).click();
    await page.getByRole('button', { name: 'Scene illumination (optional)' }).click();
    await page.getByRole('checkbox', { name: /0:00:00\.000 – 0:00:10\.000/ }).check();
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.locator('.worker-error')).toContainText('invalid scene review draft');
    await expect(page.getByRole('button', { name: 'Apply as one undoable edit' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Analyze selected scenes' }).click();
    await expect(page.getByRole('button', { name: 'Apply as one undoable edit' })).toBeVisible();
    await page.getByRole('button', { name: 'Apply as one undoable edit' }).click();
    await expect(page.locator('.worker-error')).toContainText('source or edit proxy changed');
    await expect(page.locator('.diamond')).toHaveCount(0);
  }
);

requirement(
  'PROP-004 @browser eyedropper applies an original PNG pixel and records it in recent colors',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 1;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#ff0000';
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = '#0000ff';
      context.fillRect(1, 0, 1, 1);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await page.route('**/OpenLightFX/Studio/Items/m1/Frame?*', (route) =>
      route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') })
    );
    const response = page.waitForResponse((response) => response.url().includes('/Frame?'));
    await page.getByRole('button', { name: 'Pick color from movie' }).click();
    expect((await response).status()).toBe(200);
    const image = page.getByAltText('Source frame');
    const source = page.getByRole('button', { name: /Source frame/ });
    await expect(source).toBeEnabled();
    const bounds = (await image.boundingBox())!;
    const scale = Math.min(bounds.width / 2, bounds.height);
    await source.click({
      position: {
        x: (bounds.width - 2 * scale) / 2 + scale * 1.5,
        y: bounds.height / 2,
      },
    });
    await expect(page.getByLabel('Hex', { exact: true })).toHaveValue('0000ff');
    await expect(page.getByRole('button', { name: 'Recent color 1', exact: true })).toHaveAttribute(
      'title',
      '#0000ff'
    );
    await expect(image).toHaveCount(0);
    expect(await page.locator('video').evaluate((node) => (node as HTMLVideoElement).paused)).toBe(
      true
    );
  }
);

requirement(
  'PROP-004 @browser frame failure is recoverable without changing the keyframe',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.route('**/OpenLightFX/Studio/Items/m1/Frame?*', (route) =>
      route.fulfill({ status: 500, body: 'ffmpeg failed' })
    );
    await page.getByRole('button', { name: 'Pick color from movie' }).click();
    await expect(page.getByRole('alert')).toContainText('The frame could not be sampled');
    await expect(page.getByRole('button', { name: 'Pick color from movie' })).toBeEnabled();
    await expect(page.getByLabel('Hex', { exact: true })).toHaveValue('000000');
  }
);

requirement(
  'TIME-002 @browser zoom anchors the playhead and wheel zoom and pan work',
  async ({ page }) => {
    await openEditor(page);
    const ruler = page.getByRole('slider', { name: 'Timeline ruler' });
    const bounds = (await ruler.boundingBox())!;
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    const startX = (await page.locator('.playhead').boundingBox())!.x;
    await ruler.dispatchEvent('wheel', {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2,
      ctrlKey: true,
      deltaY: -100,
      bubbles: true,
      cancelable: true,
    });
    await expect.poll(async () => (await ruler.boundingBox())!.width).toBeGreaterThan(bounds.width);
    await expect
      .poll(async () => Math.abs((await page.locator('.playhead').boundingBox())!.x - startX))
      .toBeLessThan(2);
    await ruler.dispatchEvent('wheel', {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2,
      shiftKey: true,
      deltaY: 20,
      bubbles: true,
      cancelable: true,
    });
    await expect
      .poll(() => page.locator('.timeline-scroll').evaluate((node) => node.scrollLeft))
      .toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Fit movie', exact: true }).click();
    await expect
      .poll(() => page.locator('.timeline-scroll').evaluate((node) => node.scrollLeft))
      .toBe(0);
    const fitted = (await ruler.boundingBox())!;
    expect(fitted.width).toBeCloseTo(
      (await page.locator('.timeline-scroll').boundingBox())!.width -
        (await page.locator('.lane-header').first().boundingBox())!.width,
      0
    );
  }
);

requirement(
  'TIME-010 @browser dragging clamps before unselected neighbors in both directions and is undoable',
  async ({ page }) => {
    await openEditor(page);
    const lane = page.locator('.lane').first();
    const bounds = (await lane.boundingBox())!;
    for (const fraction of [0.2, 0.4])
      await page.mouse.click(bounds.x + bounds.width * fraction, bounds.y + bounds.height / 2);
    async function positions() {
      const download = page.waitForEvent('download');
      await fileMenu(page, '^Export');
      const file = await download;
      return decodeTrack(fs.readFileSync((await file.path())!)).keyframes.map(
        (frame) => frame.timestampMs
      );
    }
    const before = await positions();
    expect(before).toHaveLength(2);
    async function drag(from: number, fraction: number) {
      await page.mouse.move(bounds.x + bounds.width * from, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * fraction, bounds.y + bounds.height / 2);
      await page.mouse.up();
    }
    await drag(0.2, 0.8);
    expect(await positions()).toEqual([3792, 4000]);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    expect(await positions()).toEqual(before);
    await drag(0.4, 0.1);
    expect(await positions()).toEqual([2000, 2208]);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    expect(await positions()).toEqual(before);
    await drag(0.2, 0.3);
    expect(await positions()).toEqual([3000, 4000]);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Undo/ }).click();
    expect(await positions()).toEqual(before);
  }
);

requirement(
  'EDIT-011 @browser save shortcut works while the title input is focused and refreshes concurrency tokens',
  async ({ page }) => {
    await openEditor(page);
    const matches: (string | undefined)[] = [];
    await page.route('**/OpenLightFX/Studio/Tracks/*', (route) => {
      matches.push(route.request().headers()['if-match']);
      return route.fulfill({ json: { updatedAt: `v${matches.length}` } });
    });
    await page.getByLabel('Track title').fill('Focused title');
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.getByLabel('Track title').fill('Focused title again');
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(matches).toEqual([undefined, 'v1']);
  }
);

requirement(
  'ERR-003 @browser a conflict offers server Reload and Save as new without losing local work',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    let stored: Buffer;
    let id: string;
    let conflict = false;
    await page.route('**/OpenLightFX/Studio/Tracks/*', (route) => {
      id = new URL(route.request().url()).pathname.split('/').at(-1)!;
      if (route.request().method() === 'GET')
        return route.fulfill({ body: stored, contentType: 'application/octet-stream' });
      if (conflict) return route.fulfill({ status: 409, body: 'The track changed on the server.' });
      stored = route.request().postDataBuffer()!;
      return route.fulfill({ json: { updatedAt: 'v1' } });
    });
    await fileMenu(page, '^Save');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const original = Buffer.from(stored!);
    conflict = true;
    await page.getByLabel('Track title').fill('My local revision');
    await fileMenu(page, '^Save');
    await expect(page.getByRole('button', { name: 'Reload', exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Save as new track', exact: true })
    ).toBeVisible();
    await page.route('**/OpenLightFX/Studio/Tracks?*', (route) =>
      route.fulfill({
        json: [{ trackId: id!, title: 'Server revision', itemId: 'm1', updatedAt: 'v2' }],
      })
    );
    const server = decodeTrack(original);
    server.metadata.title = 'Server revision';
    stored = Buffer.from(encodeTrack(server));
    const warning = page.waitForEvent('dialog');
    const click = page.getByRole('button', { name: 'Reload', exact: true }).click();
    await (await warning).accept();
    await click;
    await expect(page.getByLabel('Track title')).toHaveValue('Server revision');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const originalId = id!;
    await page.getByLabel('Track title').fill('Keep my work');
    await fileMenu(page, '^Save');
    await expect(
      page.getByRole('button', { name: 'Save as new track', exact: true })
    ).toBeVisible();
    conflict = false;
    await page.getByRole('button', { name: 'Save as new track', exact: true }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(id!).not.toBe(originalId);
    expect(decodeTrack(stored!).metadata.title).toBe('Keep my work');
    await expect(page).toHaveURL(new RegExp(`/edit/m1/${id!}$`));
  }
);

requirement(
  'SAVE-004 @browser invalid incoming fade drafts block Save and preserve authored values',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    const before = await page.getByLabel('Fade length').inputValue();
    await page.getByLabel('Fade length').fill('999999');
    let writes = 0;
    page.on('request', (request) => {
      if (request.method() === 'PUT') writes++;
    });
    await page.getByLabel('Fade length').press('Control+s');
    await expect(page.getByRole('alert')).toContainText('arrival time');
    await expect(page.getByLabel('Fade length')).toHaveValue('999999');
    await page.getByLabel('Fade length').press('Escape');
    await expect(page.getByLabel('Fade length')).toHaveValue(before);
    await expect(
      page.locator('.lane-row').filter({ hasText: 'Left' }).locator('.diamond.selected')
    ).toHaveCount(1);
    expect(writes).toBe(0);
    await expect(page.getByText('Saving…', { exact: true })).toHaveCount(0);
  }
);

requirement(
  'EDIT-008 @browser brightness changes the lane strip and export has exact inspector values',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.getByLabel('Hex', { exact: true }).fill('ff0000');
    await page.getByLabel('Brightness value').fill('40');
    await page.getByLabel('Fade type').selectOption('LINEAR');
    await page.getByLabel('Fade length').fill('500');
    await page.getByLabel('Fade length').blur();
    await expect
      .poll(() =>
        page
          .locator('.lane-canvas')
          .first()
          .evaluate((node) => {
            const canvas = node as HTMLCanvasElement;
            const ratio = canvas.width / canvas.clientWidth;
            return Math.abs(
              canvas
                .getContext('2d')!
                .getImageData(Math.floor(canvas.width * 0.4), Math.floor(4 * ratio), 1, 1).data[0] -
                102
            );
          })
      )
      .toBeLessThanOrEqual(2);
    const painted = await page
      .locator('.lane-canvas')
      .first()
      .evaluate((node) => {
        const canvas = node as HTMLCanvasElement;
        const ratio = canvas.width / canvas.clientWidth;
        return Array.from(
          canvas
            .getContext('2d')!
            .getImageData(Math.floor(canvas.width * 0.4), Math.floor(4 * ratio), 1, 1).data
        );
      });
    expect(Math.abs(painted[0] - 102)).toBeLessThanOrEqual(2);
    expect(painted.slice(1, 3)).toEqual([0, 0]);
    // The lane strip is painted at 82% opacity, so the canvas alpha is about 209.
    expect(Math.abs(painted[3] - Math.round(0.82 * 255))).toBeLessThanOrEqual(2);
    const downloaded = page.waitForEvent('download');
    await fileMenu(page, '^Export');
    const file = await downloaded;
    const track = decodeTrack(fs.readFileSync((await file.path())!));
    expect(track.keyframes[0]).toMatchObject({
      color: { r: 255, g: 0, b: 0 },
      brightness: 40,
      interpolation: 'LINEAR',
      transitionMs: 500,
    });
  }
);

requirement(
  'EDIT-005 @browser file import asks about unsaved work, warns on mismatch and preserves Cancel',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await fileMenu(page, '^Open a');
    await expect(page.getByRole('dialog')).toContainText('Save changes');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('.diamond')).toHaveCount(1);
    await fileMenu(page, '^Open a');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: "Don't save", exact: true }).click();
    const source = decodeTrack(fs.readFileSync('tests/fixtures/sampling/roundtrip.lightfx'));
    source.metadata.movieTitle = 'Other movie';
    const dialog = page.waitForEvent('dialog');
    await (
      await chooser
    ).setFiles({
      name: 'source.lightfx',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(encodeTrack(source)),
    });
    const prompt = await dialog;
    expect(prompt.message()).toContain('Other movie');
    await prompt.dismiss();
    await expect(page.locator('.diamond')).toHaveCount(1);
    await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  }
);

requirement(
  'EDIT-005 @browser leaving through the no-room link offers Save, discard and Cancel',
  async ({ page }) => {
    await openEditor(page);
    await addKeyframe(page);
    await page.getByRole('link', { name: 'Set up a room', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Save changes');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page).toHaveURL(/#/);
    await page.getByRole('link', { name: 'Set up a room', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/#\/rooms$/);
  }
);

requirement(
  'EDIT-012 @browser imported effect blocks are visible and preserved on export',
  async ({ page }) => {
    await openEditor(page);
    // Import a real protobuf through the same user-facing file control.
    await fileMenu(page, '^Open a');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: "Don't save", exact: true }).click();
    const source = decodeTrack(fs.readFileSync('tests/fixtures/sampling/roundtrip.lightfx'));
    source.metadata.movieTitle = 'Clip Short';
    source.metadata.durationMs = 10000;
    await (
      await chooser
    ).setFiles({
      name: 'effects.lightfx',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(encodeTrack(source)),
    });
    await expect(page.locator('.effect-block')).toHaveText('PULSE');
    await page.locator('.effect-block').click();
    await expect(page.getByRole('heading', { name: 'PULSE', exact: true })).toBeVisible();
    const download = page.waitForEvent('download');
    await fileMenu(page, '^Export');
    const exported = decodeTrack(fs.readFileSync((await (await download).path())!));
    expect(exported.effects).toEqual(source.effects);
  }
);
