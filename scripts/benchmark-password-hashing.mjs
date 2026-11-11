import { Miniflare } from 'miniflare';
import { pbkdf2Sync } from 'node:crypto';
import assert from 'node:assert/strict';

// Synthetic inputs only. Local timings are feasibility evidence, not proof of
// production CPU accounting or the production PBKDF2 iteration ceiling.
const candidates = [
  { hash: 'SHA-256', iterations: 600000 },
  { hash: 'SHA-512', iterations: 220000 },
];
const mf = new Miniflare({ modules: true, compatibilityDate: '2026-06-13', script: `
export default { async fetch(request) {
  const {hash,iterations} = await request.json();
  if (!iterations) return Response.json({ok:true});
  const encode = value => new TextEncoder().encode(value);
  const key = await crypto.subtle.importKey('raw', encode('synthetic-password-for-benchmark-only'), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2',hash,iterations,salt:encode('synthetic-salt-0001')},key,256);
  return Response.json({hex:[...new Uint8Array(bits)].map(n=>n.toString(16).padStart(2,'0')).join('')});
} };` });
try {
  await mf.ready;
  const invoke = candidate => mf.dispatchFetch('https://benchmark.example/', { method: 'POST', body: JSON.stringify(candidate) });
  const results = [];
  for (const candidate of [{iterations:0}, ...candidates]) {
    await (await invoke(candidate)).json();
    const timings = [];
    for (let i=0; i<5; i++) {
      const start = performance.now();
      const response = await invoke(candidate);
      assert.equal(response.status, 200);
      const result = await response.json();
      timings.push(Number((performance.now()-start).toFixed(2)));
      if (candidate.iterations) assert.equal(result.hex, pbkdf2Sync('synthetic-password-for-benchmark-only','synthetic-salt-0001',candidate.iterations,32,candidate.hash.replace('-','').toLowerCase()).toString('hex'));
    }
    results.push({...candidate,localRequestElapsedMs:timings});
  }
  console.log(JSON.stringify({checkedAt:new Date().toISOString(),runtime:'local workerd',results,
    limitation:'Local elapsed time includes transport; production CPU limits and iteration caps are not tested by this script.'},null,2));
} finally { await mf.dispose(); }
