import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test, expect } from './fixtures';
import { routes } from './routes';

type AllowEntry = { route: string; rule: string; target: string; issue: string };
const allowlist = JSON.parse(readFileSync(new URL('./axe-allowlist.json', import.meta.url), 'utf8')) as AllowEntry[];

for (const { path, role } of routes) {
  test(`${path} has no new axe violations`, async ({ page, visit }, testInfo) => {
    await visit(path, role);
    await expect(page.locator('main h1, main h2, #root h1, #root h2').first()).toBeVisible();
    const result = await new AxeBuilder({ page }).analyze();
    const violations = result.violations.flatMap((violation) =>
      violation.nodes.map((node) => ({ route: path, rule: violation.id, target: node.target.join(' '), issue: '' })),
    );
    if (process.env.AXE_DUMP_DIR) {
      mkdirSync(process.env.AXE_DUMP_DIR, { recursive: true });
      writeFileSync(`${process.env.AXE_DUMP_DIR}/${encodeURIComponent(path)}.json`, JSON.stringify(violations));
    }
    const known = allowlist.filter((entry) => entry.route === path);
    const newViolations = violations.filter((violation) => !known.some((entry) =>
      entry.rule === violation.rule && entry.target === violation.target && /^https:\/\/github\.com\/DocForum\/docforum-web\/issues\/\d+$/.test(entry.issue),
    ));
    await testInfo.attach('axe-results', {
      body: JSON.stringify({ violations: result.violations, incomplete: result.incomplete }, null, 2),
      contentType: 'application/json',
    });
    expect(newViolations, `New axe violations on ${path}`).toEqual([]);
  });
}

// ─── WCAG 1.4.4: text resizes to 200 % (issue #453) ───────────────────────
//
// Reflow at 320 px is covered by its own check; this one raises the root font
// size instead, so `rem`-based text doubles inside containers that are still
// measured in `px`. On a 1280 px viewport the page does not need to reflow, so
// a failure here is clipped or overlapping text, not a layout breakpoint.
//
// Screens: login, patient home, booking (the doctor search that starts a
// booking), doctor dashboard, facility queue and the admin dashboard. This
// repo has no dedicated `/admin/users` screen yet, so the admin dashboard
// stands in for it.

const TEXT_SIZE_ROUTES = [
  { path: '/login', role: 'patient', label: 'login' },
  { path: '/patient', role: 'patient', label: 'patient home' },
  { path: '/patient/search', role: 'patient', label: 'booking' },
  { path: '/doctor', role: 'doctor', label: 'doctor dashboard' },
  { path: '/facility', role: 'facility', label: 'facility queue' },
  { path: '/admin', role: 'admin', label: 'admin users' },
] as const;

/** Routes whose clipping is known and tracked, keyed `route → selector`. */
const TEXT_SIZE_ALLOWLIST: Record<string, string[]> = {};

interface Box {
  tag: string;
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Header controls that overlap each other, and buttons or field labels that
 * clip their own text. Both are measured after the double-size text lays out. */
async function textSizeProblems(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const visible = (element: HTMLElement) => {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const describe = (element: HTMLElement) => ({
      tag: element.tagName.toLowerCase(),
      text: (element.textContent ?? element.getAttribute('aria-label') ?? '').trim().slice(0, 60),
    });

    const controlSelector = 'header button, header a, header select, header input';
    const boxes: Box[] = Array.from(document.querySelectorAll<HTMLElement>(controlSelector))
      .filter(visible)
      .filter((element) => !element.closest('[aria-hidden="true"]'))
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return { ...describe(element), left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });

    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        // A 1 px tolerance absorbs sub-pixel rounding on adjacent flex items.
        const horizontal = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1;
        const vertical = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
        if (horizontal && vertical) {
          overlaps.push(`${a.tag} "${a.text}" overlaps ${b.tag} "${b.text}"`);
        }
      }
    }

    // A button or a field label that is taller or wider than its own content
    // box while hiding the overflow is truncating real text.
    const clippers = Array.from(
      document.querySelectorAll<HTMLElement>('button, label, th, td'),
    ).filter(visible);
    const clipped: string[] = [];
    for (const element of clippers) {
      if (element.closest('[aria-hidden="true"]')) continue;
      const style = getComputedStyle(element);
      // Visually hidden helper text (`.srOnly`-style labels, clip rectangles)
      // is not clipped copy — it is meant to be invisible.
      const rect = element.getBoundingClientRect();
      if (rect.width <= 2 || rect.height <= 2) continue;
      if (style.clip !== 'auto' || (style.clipPath && style.clipPath !== 'none')) continue;
      if (element.scrollWidth <= 1 && element.scrollHeight <= 1) continue;
      // A deliberate ellipsis (a list preview that ends in "…") is a design
      // choice, not clipped copy; only a hard cut counts here.
      if (style.textOverflow === 'ellipsis') continue;
      const hidesOverflow =
        style.overflow !== 'visible' || style.overflowY !== 'visible' || style.overflowX !== 'visible';
      if (!hidesOverflow) continue;
      if (element.scrollWidth - element.clientWidth > 1 || element.scrollHeight - element.clientHeight > 1) {
        clipped.push(`${describe(element).tag} "${describe(element).text}"`);
      }
    }

    return { overlaps, clipped };
  });
}

test.describe('200 % text size (WCAG 1.4.4)', () => {
  for (const { path, role, label } of TEXT_SIZE_ROUTES) {
    test(`${label} (${path}) keeps its text readable at 200 %`, async ({ page, visit }, testInfo) => {
      test.skip(testInfo.project.name !== 'a11y-light', 'runs in the a11y-light project only');
      await page.setViewportSize({ width: 1280, height: 900 });

      // Before any script runs, so the first layout is already at double size.
      await page.addInitScript(() => {
        document.documentElement.style.fontSize = '200%';
      });

      await visit(path, role);
      await expect(page.locator('main h1, main h2, #root h1, #root h2').first()).toBeVisible();

      const { overlaps, clipped } = await textSizeProblems(page);
      const allowed = TEXT_SIZE_ALLOWLIST[path] ?? [];
      const problems = [...overlaps, ...clipped].filter(
        (problem) => !allowed.some((selector) => problem.includes(selector)),
      );

      await testInfo.attach('text-200-results', {
        body: JSON.stringify({ overlaps, clipped, problems }, null, 2),
        contentType: 'application/json',
      });

      expect(problems, `Text at 200 % breaks on ${path}`).toEqual([]);
    });
  }
});
