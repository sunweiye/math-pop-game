import { expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

// Read-only observer in the actual installed app. It never advances the model.
function observePaint() {
  const probe = { active: true, samples: [], frame: 0, last: -Infinity };
  window.__qaNativePaint = probe;
  const observe = (time) => {
    if (!probe.active) {
      return;
    }
    if (time - probe.last >= 90) {
      probe.last = time;
      const balls = [...document.querySelectorAll('button[data-ball-id]')].map((node) => {
        const box = node.getBoundingClientRect();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        const styles = [];
        for (let parent = node; parent; parent = parent.parentElement) {
          const s = getComputedStyle(parent);
          styles.push({
            tag: parent.tagName,
            display: s.display,
            visibility: s.visibility,
            opacity: s.opacity,
            transform: s.transform,
            clipPath: s.clipPath,
            overflowX: s.overflowX,
            overflowY: s.overflowY,
          });
        }
        const inner = node.querySelector('.ball-inner');
        if (inner) {
          const s = getComputedStyle(inner);
          styles.push({
            tag: 'ball-inner',
            display: s.display,
            visibility: s.visibility,
            opacity: s.opacity,
            transform: s.transform,
            clipPath: s.clipPath,
          });
        }
        return {
          id: node.getAttribute('data-ball-id'),
          value: node.getAttribute('aria-label'),
          box: { x: box.x, y: box.y, width: box.width, height: box.height },
          styles,
          intersection: {
            width: Math.max(0, Math.min(box.right, innerWidth) - Math.max(box.left, 0)),
            height: Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0)),
          },
          hit: document.elementFromPoint(x, y)?.closest('[data-ball-id]') === node,
        };
      });
      probe.samples.push({
        time,
        balls,
        scrollY,
        viewport: [innerWidth, innerHeight],
        activeElement: document.activeElement?.textContent?.slice(0, 120),
        feedback: document.querySelector('.target-equation')?.textContent ?? '',
        modal: document.querySelector('[role="dialog"]')?.textContent,
      });
    }
    probe.frame = requestAnimationFrame(observe);
  };
  probe.frame = requestAnimationFrame(observe);
}

async function visibleState(app) {
  return app.evaluate(`(() => ({
    at:performance.now(),cleared:document.querySelector('[role=progressbar]').getAttribute('aria-valuenow'),
    target:document.querySelector('.target-card strong').textContent,
    feedback:document.querySelector('.target-equation')?.textContent ?? '',
    scrollY,viewport:[innerWidth,innerHeight],activeElement:document.activeElement?.textContent?.slice(0,120),
    balls:Array.from(document.querySelectorAll('button[data-ball-id]'),node=>({
      id:node.dataset.ballId,value:node.getAttribute('aria-label'),
      box:JSON.parse(JSON.stringify(node.getBoundingClientRect()))
    }))
  }))()`);
}

export async function checkEmptySpawnPaint(app, output, record) {
  await app.click('[role="dialog"] button', 'Restart game');
  await app.wait('!!document.querySelector(".round-setup-dialog")');
  expect(
    await app.evaluate("document.activeElement.matches('input[name=round-theme]:checked')"),
  ).toBe(true);
  expect(
    await app.evaluate(
      "document.querySelector('[role=progressbar]').getAttribute('aria-valuenow')",
    ),
  ).toBe('0');
  await app.click('.setup-actions .green');
  await app.wait("document.querySelectorAll('button[data-ball-id]:enabled').length === 6");
  await app.evaluate(`(${observePaint.toString()})()`);
  const stages = [];
  try {
    for (let i = 0; i < 3; i += 1) {
      const values = await app.evaluate(
        `Array.from(document.querySelectorAll('button[data-ball-id]'),node=>({id:node.dataset.ballId,value:Number(node.getAttribute('aria-label').split(' ')[1])}))`,
      );
      let pair;
      for (let a = 0; a < values.length && !pair; a += 1) {
        for (let b = a + 1; b < values.length; b += 1) {
          if (values[a].value + values[b].value === 10) {
            pair = [values[a], values[b]];
            break;
          }
        }
      }
      expect(pair).toBeDefined();
      for (const ball of pair) {
        await app.click(`button[data-ball-id="${ball.id}"]`);
      }
      await app.wait(
        `document.querySelectorAll('button[data-ball-id]').length === ${i === 2 ? 6 : 4 - i * 2}`,
      );
      if (i < 2) {
        await app.wait(`!document.querySelector('button[data-ball-id]').disabled`);
      }
    }
    stages.push({ stage: 'atomic-six', ...(await visibleState(app)) });
    expect(stages[0].cleared).toBe('6');
    expect(stages[0].balls).toHaveLength(6);
    expect(new Set(stages[0].balls.map(({ id }) => id)).size).toBe(6);
    expect(
      await app.evaluate(
        "document.querySelector('[role=progressbar]').getAttribute('aria-valuemax')",
      ),
    ).toBe('50');
    await app.screenshot(output + '/installed-atomic-six.png');
    await app.wait(`document.querySelectorAll('button[data-ball-id]').length === 7`);
    const first = await visibleState(app);
    stages.push({ stage: 'first-normal-spawn', ...first });
    await app.screenshot(output + '/installed-first-new-ball.png');
    await app.wait(`document.querySelectorAll('button[data-ball-id]').length === 8`);
    const second = await visibleState(app);
    stages.push({ stage: 'second-normal-spawn', ...second });
    expect(second.cleared).toBe('6');
    expect(second.target).toBe('10');
    expect(second.balls.find(({ id }) => id === first.balls[0].id)?.value).toBe(
      first.balls[0].value,
    );
    await app.screenshot(output + '/installed-second-new-ball.png');
    record('installed-batch-six-first-second-paint', stages);
  } finally {
    const samples = await app.evaluate(
      `(() => {const p=window.__qaNativePaint;p.active=false;cancelAnimationFrame(p.frame);return p.samples})()`,
    );
    await writeFile(
      output + '/installed-empty-spawn-observations.json',
      JSON.stringify(
        {
          scope:
            'actual standalone app; atomic refill-six and subsequent normal seventh/eighth births; read-only RAF paint observer; controlled random only, no model/time injection; screenshots need visual review',
          stages,
          samples,
        },
        null,
        2,
      ),
    );
    if (stages.length === 3) {
      const first = stages[1];
      const second = stages[2];
      const relevant = samples.filter(
        ({ time, modal }) => time >= stages[0].at && time <= second.at && !modal,
      );
      expect(relevant.length).toBeGreaterThan(10);
      for (const frame of relevant) {
        expect(frame.feedback).not.toContain('New pair');
        for (const old of stages[0].balls) {
          expect(frame.balls.find(({ id }) => id === old.id)?.value).toBe(old.value);
        }
        if (frame.time < first.at) {
          continue;
        }
        const ball = frame.balls.find(({ id }) => id === first.balls[0].id);
        expect(ball).toBeDefined();
        expect(ball.value).toBe(first.balls[0].value);
        expect(ball.intersection.width * ball.intersection.height).toBeGreaterThan(0);
        expect(ball.hit).toBe(true);
        expect(
          ball.styles.some(
            (s) => s.display === 'none' || s.visibility !== 'visible' || Number(s.opacity) === 0,
          ),
        ).toBe(false);
      }
    }
  }
}
