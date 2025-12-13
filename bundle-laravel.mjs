import { readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join, relative } from 'path';

/**
 * Bundle Laravel PHP files into a JavaScript module
 *
 * This script reads all PHP files from the laravel/ directory
 * and creates a JS module that exports them as a file manifest.
 */

const LARAVEL_DIR = './laravel';
const OUTPUT_FILE = './src/laravel-bundle.js';

function getAllFiles(dir, baseDir = dir) {
	const files = [];

	for (const entry of readdirSync(dir)) {
		const fullPath = join(dir, entry);
		const stat = statSync(fullPath);

		if (stat.isDirectory()) {
			files.push(...getAllFiles(fullPath, baseDir));
		} else if (entry.endsWith('.php')) {
			const relativePath = relative(baseDir, fullPath);
			files.push({
				path: '/app/' + relativePath,
				content: readFileSync(fullPath, 'utf8'),
			});
		}
	}

	return files;
}

function escapeForJS(str) {
	return str
		.replace(/\\/g, '\\\\')
		.replace(/`/g, '\\`')
		.replace(/\$/g, '\\$');
}

function bundle() {
	console.log('Bundling Laravel files...');

	const files = getAllFiles(LARAVEL_DIR);

	console.log(`Found ${files.length} PHP files`);

	const output = `// Auto-generated Laravel bundle
// Generated at: ${new Date().toISOString()}

export const laravelFiles = [
${files.map(f => `  {
    path: ${JSON.stringify(f.path)},
    content: \`${escapeForJS(f.content)}\`,
  }`).join(',\n')}
];

export function getLaravelFiles() {
  return laravelFiles;
}
`;

	writeFileSync(OUTPUT_FILE, output);
	console.log(`Bundle written to ${OUTPUT_FILE}`);
	console.log('Files included:');
	files.forEach(f => console.log(`  - ${f.path}`));
}

bundle();
