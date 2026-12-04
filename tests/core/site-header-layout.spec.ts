import { expect, test } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true });

test('the site title and header controls fit at narrow and wide widths', { tag: '@ui' }, async ({ page }) => {
  expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  const header = page.locator('.site-header');
  const display = header.getByRole('combobox', { name: '顯示內容' });
  await expect(display).toBeVisible();
  await expect(header.getByRole('button', { name: '我的收藏' })).toBeVisible();

  for (const width of [320, 361, 375, 801, 1280]) {
    await test.step(`header at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 720 });
      const geometry = await header.evaluate(async element => {
        await document.fonts.ready;
        const title = element.querySelector('.brand strong')!;
        const mark = element.querySelector('.brand-mark')!.getBoundingClientRect();
        const picker = element.querySelector('.site-mode-switch')!.getBoundingClientRect();
        const actionButton = element.querySelector('.site-header-action button')!;
        const action = actionButton.getBoundingClientRect();
        const nav = element.querySelector('.desktop-nav')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(title);
        const titleLines = range.getClientRects().length;
        const titleRight = range.getBoundingClientRect().right;
        range.selectNodeContents(actionButton);
        return {
          titleLines,
          titleRight,
          actionLines: range.getClientRects().length,
          logoWidth: mark.width,
          logoHeight: mark.height,
          pickerLeft: picker.left,
          pickerRight: picker.right,
          nextControlLeft: action.width ? action.left : nav.width ? nav.left : element.getBoundingClientRect().right,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        };
      });
      expect(geometry, `title and controls at ${width}px`).toMatchObject({ titleLines: 1 });
      expect(geometry.actionLines).toBe(width <= 800 ? 1 : 0);
      expect(geometry.logoWidth).toBeCloseTo(geometry.logoHeight, 0);
      expect(geometry.titleRight).toBeLessThan(geometry.pickerLeft);
      expect(geometry.pickerRight).toBeLessThanOrEqual(geometry.nextControlLeft + 1);
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
    });
  }
});
