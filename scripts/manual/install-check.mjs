import { chromium, expect } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pwaServer } from '../../tests/fixtures/shared/pwa-server.ts';
import { checkEmptySpawnPaint } from './paint-check.mjs';

const [dist, output, profile] = process.argv.slice(2, 5).map((path) => resolve(path));
const expectedBuild = process.argv[5];
if (!dist || !output || !profile || !expectedBuild) {
  throw new Error('Usage: node install-check.mjs DIST OUTPUT NEW_PROFILE EXPECTED_BUILD');
}
await mkdir(output, { recursive: true });
await mkdir(profile);
const report = {
  scope: 'actual CDP installation in an isolated new Chromium profile',
  expectedBuild,
  events: [],
};
function record(event, data) {
  return report.events.push({ at: new Date().toISOString(), event, data });
}
const server = await pwaServer(dist, dist);
const manifestId = server.origin + '/';
let context;
let cdp;
let installed = false;
let installAttempted = false;
let uninstalled = false;

async function appTarget(offline = false) {
  const launched = await cdp.send('PWA.launch', { manifestId });
  record('PWA.launch', launched);
  const { targetInfo } = await cdp.send('Target.getTargetInfo', { targetId: launched.targetId });
  record('target-info', targetInfo);
  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId: launched.targetId,
    flatten: false,
  });
  let nextId = 0;
  let pageLoaded = false;
  let childSessionId;
  const childTargets = [];
  const pending = new Map();
  const receive = (event) => {
    if (event.sessionId !== sessionId) {
      return;
    }
    let message = JSON.parse(event.message);
    if (message.method === 'Target.attachedToTarget' && message.params.targetInfo.type === 'page') {
      childTargets.push(message.params.targetInfo);
      childSessionId = message.params.sessionId;
    }
    if (
      message.method === 'Target.receivedMessageFromTarget' &&
      message.params.sessionId === childSessionId
    ) {
      message = JSON.parse(message.params.message);
    }
    if (message.method === 'Page.loadEventFired') {
      pageLoaded = true;
    }
    const request = pending.get(message.id);
    if (!request) {
      return;
    }
    clearTimeout(request.timer);
    pending.delete(message.id);
    if (message.error) {
      request.reject(new Error(JSON.stringify(message.error)));
    } else {
      request.resolve(message.result);
    }
  };
  cdp.on('Target.receivedMessageFromTarget', receive);
  const send = (method, params = {}, child = true) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Native target timeout: ${method}`));
      }, 10000);
      pending.set(id, { resolve, reject, timer });
      const message = JSON.stringify({ id, method, params });
      cdp
        .send('Target.sendMessageToTarget', {
          sessionId,
          message:
            child && childSessionId
              ? JSON.stringify({
                  id: ++nextId,
                  method: 'Target.sendMessageToTarget',
                  params: { sessionId: childSessionId, message },
                })
              : message,
        })
        .catch(reject);
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(JSON.stringify(result.exceptionDetails));
    }
    return result.result.value;
  };
  const wait = async (expression) => {
    const until = Date.now() + 15000;
    // Each poll must observe the previous browser evaluation before waiting and trying again; parallel polls would race the same bounded DOM condition.
    while (Date.now() < until) {
      if (await evaluate(expression)) {
        return;
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`Native app DOM condition timed out: ${expression}`);
  };
  const click = async (selector, exactText = null) => {
    const point = await evaluate(
      `(() => { const text=${JSON.stringify(exactText)}; const element = text === null ? document.querySelector(${JSON.stringify(selector)}) : Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(node=>node.textContent.trim()===text); if (!element || element.disabled) { return null; } element.scrollIntoView({block:'center',behavior:'instant'}); const box = element.getBoundingClientRect(); return {x:box.x+box.width/2,y:box.y+box.height/2} })()`,
    );
    expect(point).not.toBeNull();
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      button: 'left',
      clickCount: 1,
      ...point,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      button: 'left',
      clickCount: 1,
      ...point,
    });
  };
  if (targetInfo.type === 'tab') {
    await send(
      'Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: false, flatten: false },
      false,
    );
    const until = Date.now() + 5000;
    // Wait for the child-session event before sending subsequent commands to that session; parallel waits do not create the required session.
    while (!childSessionId && Date.now() < until) {
      await new Promise((done) => setTimeout(done, 50));
    }
    expect(childTargets.length).toBe(1);
    record('exact-tab-page-child', { parentTargetId: launched.targetId, child: childTargets[0] });
  }
  await send('Runtime.enable');
  await send('Runtime.runIfWaitingForDebugger');
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', {
    offline,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await wait('!!document.querySelector(".start-button")');
  await wait('document.readyState === "complete"');
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {Math.random=()=>0.9999999999999999;window.__qaRandomPreload=true})()`,
  });
  pageLoaded = false;
  await send('Page.reload');
  const reloadUntil = Date.now() + 15000;
  // Wait for the reload event before inspecting the new document; subsequent checks must target that completed navigation.
  while (!pageLoaded && Date.now() < reloadUntil) {
    await new Promise((done) => setTimeout(done, 50));
  }
  expect(pageLoaded).toBe(true);
  await wait('window.__qaRandomPreload === true && !!document.querySelector(".start-button")');
  expect(await evaluate('document.querySelector("meta[name=math-pop-build]").content')).toBe(
    expectedBuild,
  );
  expect(
    await evaluate(
      'Array.from(document.querySelector(".target-equation").children,node=>node.textContent.trim()).join("")',
    ),
  ).toBe('_+_=10');
  const initialValues = await evaluate(
    `Array.from(document.querySelectorAll('.ball-position[aria-hidden="true"] .ball-number'),node=>Number(node.textContent))`,
  );
  expect(initialValues).toEqual([0, 10, 1, 9, 2, 8]);
  record('random-input-preparatory-reload', {
    expectedBuild,
    initialValues,
    scope:
      'new-document random input only; ready-page reload in isolated native target, separate from update activation',
  });
  const standalone = await evaluate("matchMedia('(display-mode: standalone)').matches");
  expect((await evaluate('location.href')).startsWith(manifestId)).toBe(true);
  record('native-app-target', {
    targetId: launched.targetId,
    standalone,
    url: await evaluate('location.href'),
    offline,
    build: await evaluate('document.querySelector("meta[name=math-pop-build]").content'),
    viewport: await evaluate('[innerWidth,innerHeight]'),
  });
  expect(standalone).toBe(true);
  expect(await evaluate('document.querySelectorAll("button[data-ball-id]").length')).toBe(0);
  return {
    evaluate,
    wait,
    click,
    screenshot: async (path) =>
      writeFile(
        path,
        Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
      ),
    close: async () => {
      cdp.off('Target.receivedMessageFromTarget', receive);
      await cdp.send('Target.closeTarget', { targetId: launched.targetId });
    },
  };
}

async function play(page) {
  await page.click('.start-button');
  await page.wait("!!document.querySelector('.setup-actions .green')");
  await page.click('.setup-actions .green');
  await page.wait("document.querySelectorAll('button[data-ball-id]:enabled').length === 6");
  const values = await page.evaluate(
    `Array.from(document.querySelectorAll('button[data-ball-id]'), button => ({id:button.dataset.ballId,value:Number(button.getAttribute('aria-label').split(' ')[1])}))`,
  );
  expect(values.map(({ value }) => value).sort((a, b) => a - b)).toEqual([0, 1, 2, 8, 9, 10]);
  let pair;
  for (let i = 0; i < values.length && !pair; i += 1) {
    for (let j = i + 1; j < values.length; j += 1) {
      if (values[i].value + values[j].value === 10) {
        pair = [values[i], values[j]];
        break;
      }
    }
  }
  expect(pair).toBeDefined();
  // Send the two selection clicks in order because the second click consumes the first selection in the same game.
  for (const ball of pair) {
    await page.click(`button[data-ball-id="${ball.id}"]`);
  }
  await page.wait(
    `document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow') === '2'`,
  );
  await page.click('.pause-button');
  record('actual-play', {
    url: await page.evaluate('location.href'),
    clearedBalls: await page.evaluate(
      "document.querySelector('[role=progressbar]').getAttribute('aria-valuenow')",
    ),
  });
}

try {
  context = await chromium.launchPersistentContext(profile, {
    headless: false,
    viewport: { width: 480, height: 1000 },
  });
  cdp = await context.browser().newBrowserCDPSession();
  record('browser-version', await cdp.send('Browser.getVersion'));
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(server.origin);
  await page.locator('.app-status-button').click();
  await expect(page.getByText('Ready for offline play', { exact: true })).toBeVisible({
    timeout: 20000,
  });
  await page.locator('.app-status-dialog [data-default-focus]').click();
  await expect(page.locator('meta[name="math-pop-build"]')).toHaveAttribute(
    'content',
    expectedBuild,
  );
  await expect(page.locator('.target-equation')).toHaveText(/^_\s*\+\s*_\s*=\s*10$/);
  record(
    'manifest',
    await (await context.request.get(server.origin + '/manifest.webmanifest')).json(),
  );
  installAttempted = true;
  record(
    'PWA.install',
    await cdp.send('PWA.install', { manifestId, installUrlOrBundleUrl: server.origin + '/' }),
  );
  installed = true;
  report.windowPreference =
    'explicit PWA.changeAppUserSettings standalone; default install UI remains unverified';
  record(
    'PWA.changeAppUserSettings',
    await cdp.send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' }),
  );
  await page.goto('about:blank');
  let app = await appTarget();
  await play(app);
  await app.screenshot(output + '/installed-online.png');
  await checkEmptySpawnPaint(app, output, record);
  server.state.reachable = false;
  await context.setOffline(true);
  await app.close();
  app = await appTarget(true);
  await app.wait("!!document.querySelector('.app-status-button[data-status=installed]')");
  await app.click('.app-status-button');
  await app.wait(
    "document.querySelector('.cache-status')?.textContent === 'Offline · ready to play'",
  );
  await app.click('.app-status-dialog [data-default-focus]');
  await app.wait(
    "!!document.querySelector('.app-status-button:enabled') && !document.querySelector('[role=dialog]')",
  );
  await play(app);
  await app.screenshot(output + '/installed-offline.png');
  await app.close();
  report.result = 'passed';
} catch (error) {
  report.result = 'unverified-or-failed';
  record('error', { name: error.name, message: error.message, stack: error.stack });
  process.exitCode = 1;
} finally {
  if (installed) {
    try {
      server.state.reachable = true;
      record('PWA.uninstall', await cdp.send('PWA.uninstall', { manifestId }));
      uninstalled = true;
    } catch (error) {
      record('uninstall-error', error.message);
      report.result = 'cleanup-required';
      process.exitCode = 1;
    }
  }
  await context?.close();
  await server.close();
  if (!installAttempted || uninstalled) {
    await rm(profile, { recursive: true });
    record('new-profile-removed', profile);
  } else {
    record('new-profile-retained-for-inspection', profile);
  }
  report.manifestId = manifestId;
  report.profile = profile;
  await writeFile(output + '/install-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ result: report.result, output, installed, uninstalled }));
}
