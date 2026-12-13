import { expect, test } from '@playwright/test';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const { requirement } = await import(pathToFileURL(`${root}/e2e/harness/requirement.ts`).href);
const base = process.env.OLFX_EMBY_URL!;
const token = process.env.OLFX_API_KEY!;
const headers = { 'X-Emby-Token': token };
const browser = process.env.OLFX_LAB_BROWSER ?? 'chromium';
if (!['chromium', 'firefox'].includes(browser)) throw new Error('Invalid browser');
test.use({ browserName: browser });

requirement(
  'ILLUM-005 @fullstack authenticated illumination routes serialize camelCase and deny unauthenticated access; ILLUM-006 editor remains usable while the optional worker is offline',
  async ({ page, request }) => {
    if (process.env.OLFX_LAB !== '1' || !process.env.OLFX_MEDIA_DIR?.includes('/.emby-stack/labs/'))
      throw new Error('Isolated lab required');

    const capabilities = await request.get(`${base}/OpenLightFX/Studio/Illumination/Capabilities`, {
      headers,
    });
    expect(capabilities.status()).toBe(200);
    const capabilityBody = await capabilities.json();
    expect(capabilityBody).toHaveProperty('protocolVersion');
    expect(capabilityBody).toHaveProperty('engineState');
    expect(capabilityBody).toHaveProperty('canSubmit');
    expect(capabilityBody).not.toHaveProperty('ProtocolVersion');
    expect(capabilityBody).not.toHaveProperty('CanSubmit');

    const worker = await request.get(`${base}/OpenLightFX/Studio/Illumination/Worker`, {
      headers,
    });
    expect(worker.status()).toBe(200);
    const workerBody = await worker.json();
    for (const property of [
      'configured',
      'endpointConfigured',
      'paired',
      'pairingPending',
      'pairingExpired',
      'pairingState',
      'pairingLifecycleState',
      'errorCode',
      'bootstrapCodeAvailable',
    ]) {
      expect(workerBody).toHaveProperty(property);
    }
    expect(workerBody).not.toHaveProperty('Configured');
    expect(workerBody).not.toHaveProperty('credential');
    expect(workerBody).not.toHaveProperty('workerCredential');

    const anonymousCapabilities = await request.get(
      `${base}/OpenLightFX/Studio/Illumination/Capabilities`
    );
    expect([401, 403]).toContain(anonymousCapabilities.status());
    const anonymousWorker = await request.get(`${base}/OpenLightFX/Studio/Illumination/Worker`);
    expect([401, 403]).toContain(anonymousWorker.status());

    const viewerToken = process.env.OLFX_VIEWER_TOKEN;
    if (viewerToken) {
      const viewerHeaders = { 'X-Emby-Token': viewerToken };
      const viewerCapabilities = await request.get(
        `${base}/OpenLightFX/Studio/Illumination/Capabilities`,
        { headers: viewerHeaders }
      );
      expect(viewerCapabilities.status()).toBe(200);
      const viewerWorker = await request.get(`${base}/OpenLightFX/Studio/Illumination/Worker`, {
        headers: viewerHeaders,
      });
      expect([401, 403]).toContain(viewerWorker.status());
      const viewerPairAttempt = await request.post(`${base}/OpenLightFX/Studio/Illumination/Pair`, {
        headers: viewerHeaders,
        data: {},
      });
      expect([401, 403]).toContain(viewerPairAttempt.status());
    }

    // The test lab deliberately has no paired inference add-on. The plugin should
    // report the offline capability rather than claiming a usable inference path.
    expect(capabilityBody.canSubmit).toBe(false);
    expect(capabilityBody.reason).toBeTruthy();
    expect(workerBody.paired).toBe(false);

    const items = await request.get(`${base}/OpenLightFX/Studio/Items`, { headers });
    expect(items.ok()).toBeTruthy();
    const itemList = await items.json();
    const movie = (Array.isArray(itemList) ? itemList : itemList.Items).find(
      (item: { name: string }) => /clip-a/i.test(item.name)
    );
    expect(movie).toBeTruthy();
    const itemId = movie.itemId ?? movie.id;
    expect(itemId).toBeTruthy();
    await page.goto(
      `${base}/emby/OpenLightFX/studio/?api_key=${encodeURIComponent(token)}#/movie/${itemId}`
    );
    await expect(page.getByRole('heading', { name: movie.name, exact: true })).toBeVisible();
    await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create track', exact: true })).toBeEnabled();
  }
);
