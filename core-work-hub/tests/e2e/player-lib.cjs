// Shared by the player browser tests: a clean browser profile with a clock the test can move.
//
// The clock reads its "now" through window.__cwhClockSkew. The test keeps the skew in window.name, which stays with the
// tab across reloads; a second window is opened with the same skew in its name (see secondWindow). (Not in localStorage: reading localStorage from
// an init script on a file:// page can hand the page an empty store, which the demo then reseeds.)

async function openHub(browser, { size = { width: 1536, height: 864 }, scheme = 'light', onError } = {}) {
  const ctx = await browser.newContext({ viewport: size, colorScheme: scheme });
  await ctx.addInitScript(() => {
    try {
      const m = /^skew\w*:(-?\d+)$/.exec(window.name);
      // A new tab starts at 9:00 this morning, so a run never crosses the end of business hours by accident.
      const nine = new Date(); nine.setHours(9, 0, 0, 0);
      window.__cwhClockSkew = m ? Number(m[1]) : nine.getTime() - Date.now();
      if (!m && location.protocol !== 'about:') window.name = `skew:${window.__cwhClockSkew}`;
    } catch { /* about:blank */ }
  });
  const p = await ctx.newPage();
  if (onError) p.on('pageerror', onError);
  return { ctx, p };
}

/** Time passes: in steps a heartbeat apart (a hub that is open and awake), unless `asleep` (nobody was watching). */
async function advance(page, minutes, asleep = false) {
  for (let left = minutes; left > 0;) {
    const step = asleep ? left : Math.min(4, left);
    left -= step;
    await page.evaluate((ms) => {
      window.__cwhClockSkew = (window.__cwhClockSkew || 0) + ms;
      window.name = `skew:${window.__cwhClockSkew}`;
      window.dispatchEvent(new Event('focus')); // the hub's heartbeat
    }, step * 60000);
    await page.waitForTimeout(20);
  }
  await page.waitForTimeout(1100); // the clock on screen ticks once a second
}

/** Another hub window on the same PC, at the same moment. */
async function secondWindow(ctx, page) {
  const [w] = await Promise.all([ctx.waitForEvent('page'), page.evaluate(() => { window.open(location.href, `skewb:${window.__cwhClockSkew || 0}`); })]);
  return w;
}

module.exports = { openHub, advance, secondWindow };
