import { sanitizeMermaidSource } from '../src/services/mermaid-sanitize.js';

const samples = [
  `flowchart TD
    C --> D[new File(toURI) -> Media]
    M[eventLock.lock -> pollAll -> unlock]
    B{Game.run(events)}
    E -- trust_mode=1 --> F
    H[ round++，更新 extra_once]`,
];

for (const s of samples) {
  const out = sanitizeMermaidSource(s);
  console.log('--- in ---\n' + s);
  console.log('--- out ---\n' + out);
  const stillBad =
    /\[[^\]"']*->[^\]"']*\]/.test(out) ||
    /\{[^}"']*\([^}"']*\}/.test(out) ||
    /\s--\s+[^=\n]*[=()][^\n]*-->/.test(out);
  console.log(stillBad ? 'FAIL residual risk' : 'OK sanitized');
}
