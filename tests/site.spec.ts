import { expect, test, type Page } from "@playwright/test";

/** Collects uncaught errors and console errors, so each test can assert the page stayed clean. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

/** Whether the element with this id crosses the middle of the window, which is how the nav judges "here". */
async function isAtMidline(page: Page, id: string): Promise<boolean> {
  return page.evaluate((anchor) => {
    const box = document.getElementById(anchor)?.getBoundingClientRect();
    return !!box && box.top <= innerHeight / 2 && box.bottom > innerHeight / 2;
  }, id);
}

/** Goes to a section the way a visitor would: the nav bar on a desktop, the menu sheet on a phone. */
async function navigateTo(page: Page, label: string, isMobile: boolean) {
  if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: label }).click();
}

test("the home page renders with its heading, structured data and no errors", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");

  await expect(page).toHaveTitle(/Sambilaycord/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Sambilaycord");

  const graph = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? "{}");
  const types = graph["@graph"].map((node: { "@type": string }) => node["@type"]);
  expect(types).toEqual(expect.arrayContaining(["Person", "WebSite", "ProfilePage", "ItemList"]));

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(scrollWidth, "no sideways scroll").toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("the nav takes a trip to each section and hands the page back", async ({ page, isMobile }) => {
  const errors = watchErrors(page);
  await page.goto("/");

  for (const [label, id] of [
    ["Journey", "journey"],
    ["Contact", "contact"],
    ["About", "about"],
    ["Pantry", "toolbox"],
  ]) {
    await navigateTo(page, label, isMobile);
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect.poll(() => isAtMidline(page, id), { timeout: 5_000 }).toBe(true);
    // The trip's overlay is gone and the page scrolls again.
    await expect(page.locator(".fixed.inset-0.z-30")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveClass(/lenis-stopped/);
  }
  expect(errors).toEqual([]);
});

test("the phone menu opens, follows a link and folds away", async ({ page, isMobile }) => {
  test.skip(!isMobile, "the menu sheet is for phones");
  await page.goto("/");

  const button = page.getByRole("button", { name: "Open menu" });
  await button.click();
  await expect(page.getByRole("button", { name: "Close menu" })).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();

  await navigateTo(page, "Pantry", true);
  await expect(page.locator("[aria-expanded]")).toHaveAttribute("aria-expanded", "false");
  await expect(page).toHaveURL(/#toolbox$/);
});

test("without motion, every nav anchor sits on its section", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/");

  for (const [id, section] of [
    ["about", ".about-layout"],
    ["journey", ".room-close-up--board"],
    ["toolbox", ".room-close-up--pantry"],
    ["contact", ".contact-content"],
  ]) {
    const [anchorTop, sectionTop] = await page.evaluate(
      ([anchor, selector]) => [document.getElementById(anchor)!.getBoundingClientRect().top, document.querySelector(selector)!.getBoundingClientRect().top],
      [id, section],
    );
    expect(Math.abs(anchorTop - sectionTop), `#${id} lines up with ${section}`).toBeLessThan(2);
  }
  await context.close();
});

test("pressing the lamp switches the site between daylight and lamplight", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "light" });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/dark/);

  // Pointing at the lamp lights its cone as a preview, even by daylight.
  const lamp = page.locator(".hero-scene .desk-chain-button");
  await lamp.hover();
  await expect(page.locator(".desk .desk-lamp-light").first()).toHaveCSS("opacity", "1");

  await lamp.click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await lamp.click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  expect(errors).toEqual([]);
  await context.close();
});

test("a missing page is a real 404 that leads home", async ({ page, isMobile }) => {
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page wandered off.");
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);

  await navigateTo(page, "Journey", isMobile);
  await expect(page).toHaveURL(/\/#journey$/);
});

test("a shared link opens on its section, and a reload goes back to the hero", async ({ page }) => {
  await page.goto("/#journey");
  await expect(page).toHaveURL(/\/#journey$/);
  await expect.poll(() => isAtMidline(page, "journey")).toBe(true);

  await page.reload();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test("a reload opens on the hero, wherever the page was scrolled", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight / 2));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await page.reload();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test("back and forward still step between the sections of a visit", async ({ page, isMobile }) => {
  await page.goto("/");
  await navigateTo(page, "Journey", isMobile);
  await expect.poll(() => isAtMidline(page, "journey"), { timeout: 5_000 }).toBe(true);
  await expect(page.locator("html")).not.toHaveClass(/lenis-stopped/);

  await page.goBack();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await page.goForward();
  await expect.poll(() => isAtMidline(page, "journey")).toBe(true);
});

test("the desk's parts are links that fly to their pages", async ({ page }) => {
  const errors = watchErrors(page);
  for (const [selector, id] of [
    ['.desk-hotspot[data-hotspot="laptop"]', "about"],
    ['.desk-hotspot[data-hotspot="board"]', "journey"],
    ['.desk-hotspot[data-hotspot="shelf"]', "toolbox"],
  ] as const) {
    await page.goto("/");
    await expect(page.locator(selector)).toBeVisible();
    await page.locator(selector).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect.poll(() => isAtMidline(page, id), { timeout: 5_000 }).toBe(true);
    // The trip's overlay is gone and the page scrolls again.
    await expect(page.locator(".fixed.inset-0.z-30")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveClass(/lenis-stopped/);
  }
  expect(errors).toEqual([]);
});

test("the search and answer-engine files are served",async ({ request }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Sitemap: https://www.sambilaycord.site/sitemap.xml");
  expect(robots).toContain("GPTBot");

  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>https://www.sambilaycord.site/</loc>");

  const llms = await request.get("/llms.txt");
  expect(llms.headers()["content-type"]).toContain("text/markdown");
  expect(await llms.text()).toContain("# Sambilaycord");

  const image = await request.get("/opengraph-image");
  expect(image.headers()["content-type"]).toBe("image/png");

  const home = await request.get("/");
  expect(home.headers()["x-content-type-options"]).toBe("nosniff");
  expect(home.headers()["x-frame-options"]).toBe("DENY");
});
