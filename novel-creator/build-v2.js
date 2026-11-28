/**
 * build-v2.js - v2 TypeScript Module Builder
 * Uses esbuild to bundle v2 TypeScript into a single injectable JS file
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT_DIR = __dirname;
const SRC_DIR = path.join(ROOT_DIR, 'src');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
if (!fs.existsSync(DIST_DIR)) {
    fs.mkdirSync(DIST_DIR, { recursive: true });
}

console.log('\n=== v2 TypeScript Build (esbuild) ===\n');

// Clean old v2 bundles
const v2Files = ['v2-loader.js', 'novel-creator-v2.js', 'novel-creator-v2.min.js'];
for (const f of v2Files) {
    const p = path.join(DIST_DIR, f);
    if (fs.existsSync(p)) {
        fs.unlinkSync(p);
        console.log('  Deleted old bundle:', f);
    }
}

// Step 1: TypeScript compilation
console.log('\n  [1/2] Compiling TypeScript...');
try {
    const tscPath = path.join(ROOT_DIR, 'src', 'node_modules', 'typescript', 'bin', 'tsc');
    execSync('node "' + tscPath + '" --project tsconfig.json', {
        cwd: ROOT_DIR,
        stdio: 'inherit'
    });
    console.log('  TypeScript compilation done');
} catch (e) {
    console.error('  TypeScript compilation failed!');
    process.exit(1);
}

// Step 2: esbuild bundling
console.log('\n  [2/2] esbuild bundling...');
const esbuild = require(path.join(ROOT_DIR, 'src', 'node_modules', 'esbuild'));

const indexPath = path.join(SRC_DIR, 'index.ts');
if (!fs.existsSync(indexPath)) {
    console.error('  index.ts not found!');
    process.exit(1);
}

esbuild.build({
    entryPoints: [indexPath],
    bundle: true,
    minify: false,
    outfile: path.join(DIST_DIR, 'novel-creator-v2.js'),
    format: 'iife',
    globalName: 'NovelCreatorV2',
    platform: 'browser',
    target: ['es2020'],
    logLevel: 'info'
}).then(result => {
    const outPath = path.join(DIST_DIR, 'novel-creator-v2.js');
    const size = fs.statSync(outPath).size;
    console.log('  Output:', path.basename(outPath), '(' + size + ' bytes)');
    console.log('\n✓ v2 build complete!');
    console.log('  Location:', outPath);
}).catch(e => {
    console.error('  esbuild failed:', e.message);
    process.exit(1);
});
