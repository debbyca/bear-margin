import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const version = process.argv[2] || pkg.version;

if (!version) {
  console.error('Could not determine version from package.json or CLI args.');
  process.exit(1);
}

const dmgPath = resolve(
  root,
  `src-tauri/target/release/bundle/dmg/Antler_${version}_aarch64.dmg`,
);

if (!existsSync(dmgPath)) {
  console.error(`DMG not found at: ${dmgPath}`);
  console.error('Run `npm run build:mac` first.');
  process.exit(1);
}

const sha256 = createHash('sha256').update(readFileSync(dmgPath)).digest('hex');
const caskPath = resolve(root, 'Casks/antler.rb');
let cask = readFileSync(caskPath, 'utf8');

const nextVersionLine = `  version "${version}"`;
const nextShaLine = `  sha256 "${sha256}"`;

if (!/^  version ".*"$/m.test(cask) || !/^  sha256 ".*"$/m.test(cask)) {
  console.error('Unexpected Casks/antler.rb format; could not find version/sha256 lines.');
  process.exit(1);
}

cask = cask
  .replace(/^  version ".*"$/m, nextVersionLine)
  .replace(/^  sha256 ".*"$/m, nextShaLine);

writeFileSync(caskPath, cask, 'utf8');
console.log(`Updated Casks/antler.rb -> version ${version} (sha256: ${sha256})`);
