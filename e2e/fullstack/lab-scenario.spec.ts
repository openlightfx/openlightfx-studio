import { test } from '@playwright/test';
import { runLabScenario } from '../lab/scenario';

const browser = process.env.OLFX_LAB_BROWSER ?? 'chromium';
if (!['chromium', 'firefox'].includes(browser)) throw new Error('Invalid lab browser');
test.use({ browserName: browser as 'chromium' | 'firefox' });

test('LAB-SCENARIO declarative room, track and independent expectations', async ({
  page,
  request,
}, testInfo) => {
  await runLabScenario(page, request, testInfo);
});
