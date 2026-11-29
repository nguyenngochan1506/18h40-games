import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import { listenForLeanWheel } from './cameraInput.ts';

test('lean wheel cancels scene scrolling and leaves the hand, panels and browser zoom alone', () => {
  const window = new Window();
  window.document.body.innerHTML = '<main class="board-scene"><div id="scene"><canvas></canvas><button class="projected-hand-card"><span></span></button></div><aside></aside></main>';
  const node = (selector: string) => window.document.querySelector(selector)!;
  const deltas: number[] = [];
  const stop = listenForLeanWheel(node('#scene') as unknown as HTMLElement, delta => deltas.push(delta));
  const wheel = (selector: string, deltaY: number, ctrlKey = false) =>
    node(selector).dispatchEvent(Object.assign(new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY }), { ctrlKey }));

  assert.equal(wheel('canvas', -120), false);
  assert.equal(wheel('canvas', 120), false);
  assert.deepEqual(deltas, [.12, -.12]);
  assert.equal(wheel('.projected-hand-card span', -120), true);
  assert.equal(wheel('aside', -120), true);
  assert.equal(wheel('canvas', -120, true), true);
  stop();
  assert.equal(wheel('canvas', -120), true);
  assert.deepEqual(deltas, [.12, -.12]);
  window.close();
});

test('lean wheel ignores the visible bounds of panels that pass pointer events to the canvas', () => {
  const window = new Window();
  window.document.body.innerHTML = `<main class="board-scene">
    <div id="scene"><canvas></canvas></div>
    <div class="game-wait" style="pointer-events: none"></div>
    <div class="turn-banner" style="pointer-events: none"></div>
    <div class="decision-overlay" style="pointer-events: none"></div>
  </main>`;
  const canvas = window.document.querySelector('canvas')!;
  const panels = [...window.document.querySelectorAll('.game-wait,.turn-banner,.decision-overlay')];
  panels.forEach((panel, index) => {
    panel.getBoundingClientRect = () => new window.DOMRect(index * 120, 40, 100, 40);
  });
  const deltas: number[] = [];
  const stop = listenForLeanWheel(canvas.parentElement as unknown as HTMLElement, delta => deltas.push(delta));
  const wheel = (clientX: number, clientY: number) =>
    canvas.dispatchEvent(Object.assign(new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 }), { clientX, clientY }));

  for (const clientX of [50, 170, 290]) assert.equal(wheel(clientX, 60), true);
  assert.deepEqual(deltas, []);
  assert.equal(wheel(50, 90), false);
  assert.deepEqual(deltas, [.1]);
  stop();
  window.close();
});
