// Copia o compilador Solidity (solc-js) para public/solc, de onde o navegador o carrega num Web Worker.
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let src;
try {
  src = join(dirname(require.resolve('solc/package.json')), 'soljson.js');
} catch {
  console.warn('[akribe] pacote "solc" ainda não instalado; pulei a cópia do soljson.js');
  process.exit(0);
}
const destDir = join(root, 'public', 'solc');
mkdirSync(destDir, { recursive: true });
if (existsSync(src)) {
  copyFileSync(src, join(destDir, 'soljson.js'));
  console.log('[akribe] soljson.js copiado para public/solc/');
}
