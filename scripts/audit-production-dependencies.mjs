import { readFileSync } from 'node:fs';
// The documented npm Bulk Advisory endpoint only receives public package names
// and locked versions. No credentials, repository files, or user data are sent.
const lock=JSON.parse(readFileSync('package-lock.json','utf8'));
const packages={};
for(const [path,item] of Object.entries(lock.packages)) {
  if(!path || item.dev || !item.version) continue;
  if(item.resolved && !item.resolved.startsWith('https://registry.npmjs.org/')) throw new Error('Review non-public dependency before auditing');
  const name=path.slice(path.lastIndexOf('node_modules/')+'node_modules/'.length);
  packages[name]=[...new Set([...(packages[name] || []),item.version])];
}
const response=await fetch('https://registry.npmjs.org/-/npm/v1/security/advisories/bulk',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(packages),signal:AbortSignal.timeout(30000)});
if(!response.ok) throw new Error('Dependency advisory service unavailable: '+response.status);
const advisories=await response.json();
const findings=Object.entries(advisories).flatMap(([name,items])=>items.map(item=>({name,lockedVersions:packages[name],severity:item.severity,title:item.title,url:item.url})));
console.log(JSON.stringify({checkedAt:new Date().toISOString(),packages:Object.keys(packages).length,findings},null,2));
if(findings.some(item=>['high','critical'].includes(item.severity))) process.exitCode=1;
