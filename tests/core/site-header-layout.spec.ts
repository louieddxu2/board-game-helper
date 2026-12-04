import { expect, test } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true });

test('the site title and header controls fit at narrow and wide widths', { tag: '@ui' }, async ({ page }) => {
  expect((await page.request.post('/api/auth/dev', { data: {} })).ok()).toBe(true);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  const header = page.locator('.site-header');
  const display = header.getByRole('button', { name: '顯示', exact: true });
  const menu = header.getByRole('menu', { name: '顯示', exact: true });
  const homeAction = header.getByRole('button', { name: '我的收藏' });
  await expect(display).toBeVisible();
  await expect(homeAction).toBeVisible();

  for (const width of [320, 361, 375, 801, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    for (const mode of ['all', 'wrong', 'uncertain']) await test.step(`${mode} header at ${width}px`, async () => {
      const questions = mode === 'uncertain';
      const name = questions ? '不確定的桌遊規則' : '玩錯的桌遊規則';
      await display.tap();
      await expect(menu).toBeVisible();
      const popup = (await menu.boundingBox())!;
      const trigger = (await display.boundingBox())!;
      expect(popup.x).toBeGreaterThanOrEqual(0);
      expect(popup.x + popup.width).toBeLessThanOrEqual(width);
      expect(popup.y).toBeGreaterThanOrEqual(trigger.y + trigger.height);
      await menu.getByRole('menuitemradio', { name: mode === 'all' ? '全部' : name, exact: true }).tap();
      await expect(menu).toBeHidden();
      await expect(header.getByRole('link', { name: `${name}首頁` }).locator('strong')).toHaveText(name);
      const showHomeAction = !questions && width <= 800;
      if (showHomeAction) await expect(homeAction).toBeVisible();
      else await expect(homeAction).toBeHidden();
      const geometry = await header.evaluate(async element => {
        await document.fonts.ready;
        const title = element.querySelector('.brand strong')!;
        const mark = element.querySelector('.brand-mark')!.getBoundingClientRect();
        const picker = element.querySelector('.site-mode-switch')!.getBoundingClientRect();
        const actionButton = element.querySelector('.site-header-action button');
        const action = actionButton?.getBoundingClientRect();
        const nav = element.querySelector('.desktop-nav')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(title);
        const titleLines = range.getClientRects().length;
        const titleRight = range.getBoundingClientRect().right;
        if (actionButton) range.selectNodeContents(actionButton);
        return {
          titleLines,
          titleRight,
          actionLines: actionButton ? range.getClientRects().length : 0,
          logoWidth: mark.width,
          logoHeight: mark.height,
          pickerLeft: picker.left,
          pickerRight: picker.right,
          nextControlLeft: action?.width ? action.left : nav.width ? nav.left : element.getBoundingClientRect().right,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        };
      });
      expect(geometry, `title and controls at ${width}px`).toMatchObject({ titleLines: 1 });
      expect(geometry.actionLines).toBe(showHomeAction ? 1 : 0);
      expect(geometry.logoWidth).toBeCloseTo(geometry.logoHeight, 0);
      expect(geometry.titleRight).toBeLessThan(geometry.pickerLeft);
      expect(geometry.pickerRight).toBeLessThanOrEqual(geometry.nextControlLeft + 1);
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
    });
  }

  await display.press('Enter');
  await expect(menu.getByRole('menuitemradio', { name: '不確定的桌遊規則', checked: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  await expect(header.getByRole('button', { name: '搜尋' })).toBeFocused();
});
