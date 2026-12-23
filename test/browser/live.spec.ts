import { expect, test } from '@playwright/test';

test('the live page says that it is not built yet, under the same security headers', async ({ page }) => {
  const said: string[] = [];
  page.on('console', (m) => said.push(m.text()));
  page.on('pageerror', (e) => said.push(e.message));
  const answer = await page.goto('./');
  expect(answer?.headers()['content-security-policy']).toContain("default-src 'none'");
  await expect(page.getByRole('main')).toHaveText('Not built yet');
  expect(said).toEqual([]);
});
