import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const outDir = path.join(rootDir, 'public');

const indexHtml = fs.readFileSync(path.join(rootDir, 'Index.html'), 'utf8');
const stylesHtml = fs.readFileSync(path.join(rootDir, 'Styles.html'), 'utf8');
const scriptsHtml = fs.readFileSync(path.join(rootDir, 'Scripts.html'), 'utf8');

let output = indexHtml;

// Replace GAS <base target="_top"> and add mobile viewport meta tag
output = output.replace(
  /<base\s+target="_top"\s*\/?>/i,
  '<meta name="viewport" content="width=device-width, initial-scale=1">'
);

// Inline Styles.html (use callback so '$' characters remain literal)
output = output.replace(
  /<\?!=\s*include\(['"]Styles['"]\);\s*\?>/,
  () => stylesHtml
);

// Load Vercel bridge before inline Scripts.html
output = output.replace(
  /<\?!=\s*include\(['"]Scripts['"]\);\s*\?>/,
  () => `<script src="/gas-bridge.js"></script>\n${scriptsHtml}`
);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'index.html'), output, 'utf8');
console.log('Built public/index.html successfully.');
