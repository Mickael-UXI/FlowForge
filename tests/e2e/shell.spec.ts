/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

/** WCAG contrast between an element's text and the background painted under it. */
const contrast = (element: Element) => {
  const parse = (color: string) => color.match(/[\d.]+/g)!.map(Number);
  let background = [255, 255, 255];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const value = parse(getComputedStyle(node).backgroundColor);
    if (value.length < 4 || value[3]! > 0.5) {
      background = value;
      break;
    }
  }
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.slice(0, 3).map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [light, dark] = [luminance(parse(getComputedStyle(element).color)), luminance(background)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
};

for (const colorScheme of ['light', 'dark'] as const) {
  test(`sidebar controls stay legible with the ${colorScheme} system theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/app');

    for (const name of ['Tema do sistema', 'Sair']) {
      const button = page.getByRole('button', { name });
      await expect(button).toBeVisible();
      expect(await button.evaluate(contrast)).toBeGreaterThanOrEqual(4.5);
    }
  });
}
