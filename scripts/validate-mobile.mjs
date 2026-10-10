import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const selected=[
 'apps/iwiki-web/src/views/HomeView.test.ts',
 'apps/iwiki-web/src/constants/home-sections.test.ts',
 'packages/sse-ui/src/utils/pm-text-offset.test.ts',
 'packages/sse-ui/src/markdown/md-roundtrip.test.ts',
];
mkdirSync('.mobile-test-out',{recursive:true});
const outputs=[];
for(let i=0;i<selected.length;i++){
 const output=`.mobile-test-out/test-${i}.mjs`;
 await build({entryPoints:[selected[i]],outfile:output,bundle:true,platform:'node',format:'esm',packages:'external'});
 outputs.push(output);
}
const output=execFileSync(process.execPath,['--test',...outputs],{encoding:'utf8',maxBuffer:4*1024*1024});
writeFileSync('mobile-regression.log',output);
process.stdout.write(output.split('\n').slice(-10).join('\n'));
