import { test, expect } from '@playwright/test';

test.describe('SRA Basic Flow', () => {
    test('should load the landing page', async ({ page }) => {
        await page.goto('/');

        // Check for main title or branding
        const title = page.locator('h1');
        await expect(title).toContainText(/Requirements/i);
    });

    test('should navigate to login page', async ({ page }) => {
        await page.goto('/');
        await page.getByRole('navigation').first().getByRole('link', { name: 'Sign in', exact: true }).click();
        await expect(page).toHaveURL(/\/auth\/login$/);
    });

    test('should have valid page title', async ({ page }) => {
        await page.goto('/');

        // Verify page loaded by checking title
        await expect(page).toHaveTitle(/SRA|Smart Requirements Analyzer/i);
    });

    test('keeps the mobile menu accessible on short phones', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto('/');
        const toggle = page.getByRole('button', { name: 'Toggle menu' });
        const menu = page.locator('#landing-mobile-menu');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(menu).toHaveAttribute('inert', '');
        await expect(menu.getByRole('link', { name: 'Docs' })).toHaveCount(0);
        await toggle.focus();
        await page.keyboard.press('Tab');
        expect(await menu.evaluate(element => element.contains(document.activeElement))).toBe(false);
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        const signup = menu.getByRole('link', { name: 'Get started' });
        await signup.scrollIntoViewIfNeeded();
        await expect(signup).toBeInViewport();
        await signup.focus();
        await page.keyboard.press('Tab');
        await expect(toggle).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(signup).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(toggle).toBeFocused();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    test('closes the docs navigation drawer after choosing a chapter on mobile', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 700 });
        await page.goto('/docs');
        await expect(page.getByRole('button', { name: 'Search documentation' })).toBeVisible();
        await page.getByRole('button', { name: 'Toggle navigation menu' }).click();
        const drawer = page.getByRole('dialog', { name: 'Documentation Navigation' });
        await drawer.getByRole('link', { name: /Getting Started/i }).click();
        await expect(page).toHaveURL(/\/docs\/getting-started$/);
        await expect(drawer).toBeHidden();
    });
});
