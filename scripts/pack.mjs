// Builds release tarballs into artifacts/ and checks what is inside them.
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

rmSync('artifacts', { recursive: true, force: true });
mkdirSync('artifacts');

const json = execSync(
  'npm pack --json --pack-destination artifacts -w @m.magd/widget-manager-core -w @m.magd/widget-manager-dom -w @m.magd/widget-manager-react -w @m.magd/widget-manager-angular',
  { encoding: 'utf8' },
);
const parsed = JSON.parse(json);
const packages = Array.isArray(parsed) ? parsed : Object.values(parsed);

let bad = false;
for (const p of packages) {
  const unexpected = p.files.filter((f) => !/^(package\.json|README\.md|LICENSE|dist\/.+\.(js|d\.ts|css))$/.test(f.path));
  console.log(`${p.filename}  packed ${p.size} B, unpacked ${p.unpackedSize} B, ${p.files.length} files`);
  if (unexpected.length) {
    bad = true;
    console.error('  unexpected files:', unexpected.map((f) => f.path));
  }
}
if (bad || packages.length !== 4) process.exit(1);
