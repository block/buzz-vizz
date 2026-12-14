// Production React, real Canvas 2D. All data is synthetic. No relay or Buzz host needed.
import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { bindReact } from "../src/react";
import { buildConnectomeGraph, classifyGraphTraces } from "../src/art-connectome-model";
import { artPref } from "../src/art-audio";
import { midnight, sum } from "../src/art-drafting-lib";
import { dayHistory } from "../src/art-drafting-history";
import { SmallMultiplesVignette } from "../src/art-multiples";
import { buildPulsarSeries } from "../src/art-pulsar-model";
import { renderPulsarCanvas } from "../src/art-pulsar-renderer";
import { emitLiveEvents } from "../src/relay-bridge";

bindReact(React);
const results = { browser: navigator.userAgent };
function measure(name, fn, count = 11) {
  const times = [];
  for (let i = 0; i < count + 3; i++) {
    const start = performance.now();
    fn(i);
    if (i >= 3) times.push(performance.now() - start);
  }
  results[name] = +times.sort((a, b) => a - b)[count >> 1].toFixed(3);
}

function day(start, seed) {
  const slots = (n, mod) => Uint16Array.from({ length: n }, (_, i) => (i * 7 + seed) % mod);
  const human5m = slots(288, 31), agent5m = slots(288, 37);
  const quarters = (a) => Uint16Array.from({ length: 96 }, (_, i) => sum(a.subarray(i * 3, i * 3 + 3)));
  return {
    start, human: quarters(human5m), agent: quarters(agent5m), human5m, agent5m,
    humans: Array.from({ length: 400 }, (_, i) => i + seed),
    agents: Array.from({ length: 100 }, (_, i) => 1000 + i + seed),
    total: sum(human5m) + sum(agent5m),
  };
}

function run() {
  const now = new Date(2026, 10, 18, 12).getTime() / 1000;
  const historyDays = Array.from({ length: 179 }, (_, i) => day(midnight(now, 179 - i), i));
  const today = midnight(now);
  const seriesParams = { nowSec: now, historyDays, earliestStartSec: historyDays[0].start, order: "newest-front" };
  const seriesCache = new Map();
  let series;
  const updates = Array.from({ length: 10 }, (_, i) => day(today, i));
  measure("Pulse 180 days, 10 live series updates (ms)", () => {
    for (const todayRow of updates) series = buildPulsarSeries({ ...seriesParams, todayRow }, seriesCache);
  });
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  const cache = {};
  const params = {
    ctx, width: 960, height: 720, dpr: 1, days: series.days, ceiling: series.summary.ceiling,
    grain: "week", scale: "linear", relief: 7, light: false, compact: false, focusIndex: null,
    focusSlot: null, nowSlot: 54, todayStartSec: today,
  };
  measure("Pulse live beacon frame including pixel readback (ms)", (i) => {
    renderPulsarCanvas({ ...params, livePulse: 1 - i / 35 }, cache);
    ctx.getImageData(480, 360, 1, 1);
  }, 31);
  measure("Pulse backfill frame including pixel readback (ms)", (i) => {
    renderPulsarCanvas({ ...params, livePulse: 0, cursorSec: today - (100 + i / 10) * 86400 }, cache);
    ctx.getImageData(480, 360, 1, 1);
  });
  measure("Pulse new data plus 6 frames including readback (ms)", (i) => {
    const next = buildPulsarSeries({ ...seriesParams, todayRow: updates[i % 10] }, seriesCache);
    for (let frame = 0; frame < 6; frame++) {
      renderPulsarCanvas({ ...params, days: next.days, ceiling: next.summary.ceiling, livePulse: 1 - frame / 30 }, cache);
      ctx.getImageData(480, 360, 1, 1);
    }
  }, 5);
  // Outside the timed loops, compare cached draws to full repaints as inputs change.
  const reference = document.createElement("canvas");
  reference.width = canvas.width;
  reference.height = canvas.height;
  const direct = reference.getContext("2d");
  for (const change of [
    {}, { light: true }, { focusIndex: 2, focusSlot: 10 }, { focusIndex: 2, focusSlot: 20 },
    { scale: "log" }, { ceiling: 90 }, { days: [...series.days].reverse() },
  ]) {
    const frame = { ...params, livePulse: 0.6, ...change };
    renderPulsarCanvas(frame, cache);
    renderPulsarCanvas({ ...frame, ctx: direct });
    const actual = ctx.getImageData(0, 0, 960, 720).data;
    const expected = direct.getImageData(0, 0, 960, 720).data;
    if (!actual.every((v, i) => v === expected[i])) throw new Error("Cached Pulse frame differs from full repaint");
  }
  dayHistory.list = () => historyDays;
  dayHistory.subscribe = () => () => {};
  artPref.set("multiples-range", "all");
  for (const renderer of ["coronagraph", "heatmap"]) {
    artPref.set("multiples-renderer", renderer);
    for (const layout of ["grid", "calendar"]) {
      artPref.set("multiples-layout", layout);
      const div = document.body.appendChild(document.createElement("div"));
      const root = createRoot(div);
      flushSync(() => root.render(React.createElement(SmallMultiplesVignette, { onControls() {} })));
      if (!div.querySelector(`[data-renderer="${renderer}"]`)) throw new Error("Renderer mismatch");
      const cells = div.querySelectorAll("button[data-day-key]");
      if (cells.length !== historyDays.length) throw new Error("Unexpected cell count " + cells.length);
      if (renderer === "heatmap") {
        const bands = div.querySelectorAll("canvas.bv-mult-quilt-canvas");
        if (!bands.length || !Array.from(cells).every(cell => cell.dataset.heatRes === "5m"))
          throw new Error("Expected five-minute Heatmap cells");
        for (const band of bands) {
          const pixels = band.getContext("2d").getImageData(0, 0, band.width, band.height).data;
          if (!pixels.some((v, i) => i % 4 === 3 && v > 0)) throw new Error("Empty Heatmap canvas");
        }
      }
      measure(`Small Multiples ${renderer} ${layout} select and commit (ms)`, (i) => {
        flushSync(() => cells[i].click());
        if (cells[i].getAttribute("aria-pressed") !== "true") throw new Error("Selection failed");
      });
      root.unmount();
      div.remove();
    }
  }
  for (const depth of [8, 2000]) {
    const id = (i) => i.toString(16).padStart(64, "0");
    const messages = Array.from({ length: 4000 }, (_, i) => ({
      id: id(i), pubkey: id(5000 + i % 100), kind: 9, created_at: today + i,
      content: "reply", tags: [["h", "ch" + (Math.floor(i / depth) % 60)],
        ...(i % depth ? [["e", id(i - 1), "", "reply"]] : [])],
    }));
    measure("Trace graph and classification, 4k events, chain length " + depth + " (ms)", () => {
      const graph = buildConnectomeGraph(messages, {
        nowMs: now * 1000, typingSignals: [], resolveChannelName: (ch) => ch,
        resolveProfile: (pk) => ({ name: pk, isAgent: false }),
      });
      if (graph.events.length !== messages.length || classifyGraphTraces(graph).counts.all !== 4000 / depth)
        throw new Error("Unexpected graph");
    }, 5);
  }
  const events = Array.from({ length: 16384 * 13 }, (_, i) => ({
    id: i.toString(16).padStart(64, "0"), kind: 9,
  }));
  measure("Bridge 16k unique live events (ms)", (i) => {
    emitLiveEvents(events.slice(i * 16384, (i + 1) * 16384));
  }, 9);
}
try {
  run();
  document.body.appendChild(document.createElement("pre")).textContent = JSON.stringify(results, null, 2);
} catch (e) {
  document.body.textContent = e.stack;
}
