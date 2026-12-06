import { performance } from 'node:perf_hooks';
import { normalizeFeedItem } from '../src/utils.ts';

const sizes = [30, 250, 1000];
const now = Date.now();
const scenarios = [
  { name: 'recent', publishedDate: new Date(now - 24 * 60 * 60 * 1000).toISOString() },
  { name: 'archived', publishedDate: new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString() },
];
const warmups = 5;
const runs = 21;

for (const scenario of scenarios) {
  for (const size of sizes) {
    const items = Array.from({ length: size }, (_, index) => ({
      id: `${scenario.name}-${index}`,
      title: `Nepal government policy update ${index}`,
      content: 'A representative notice describing a government update.',
      publishedDate: scenario.publishedDate,
      author: { department: 'Ministry' },
    }));

    for (let index = 0; index < warmups; index += 1) {
      items.forEach((item, itemIndex) => normalizeFeedItem(item, 'government', itemIndex));
    }

    const samples = [];
    for (let index = 0; index < runs; index += 1) {
      const start = performance.now();
      items.forEach((item, itemIndex) => normalizeFeedItem(item, 'government', itemIndex));
      samples.push(performance.now() - start);
    }

    samples.sort((left, right) => left - right);
    const medianMs = samples[Math.floor(samples.length / 2)];
    const p95Ms = samples[Math.floor(samples.length * 0.95)];
    console.log(
      JSON.stringify({
        scenario: scenario.name,
        size,
        medianMs: Number(medianMs.toFixed(3)),
        p95Ms: Number(p95Ms.toFixed(3)),
        medianMicrosecondsPerItem: Number(((medianMs * 1000) / size).toFixed(2)),
      }),
    );
  }
}
