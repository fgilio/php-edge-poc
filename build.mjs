import * as esbuild from 'esbuild';
import { readFileSync, mkdirSync, copyFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { dirname, join, resolve, relative } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Bundle Laravel PHP files into JavaScript
function bundleLaravel() {
	const LARAVEL_DIR = join(__dirname, 'laravel-real');
	const OUTPUT_FILE = join(__dirname, '.generated', 'laravel-bundle.js');

	// File extensions to include
	const INCLUDE_EXTENSIONS = ['.php', '.env'];
	// Files to skip (tests, dev tools, etc.)
	const SKIP_DIRS = ['tests', 'node_modules', '.git'];

	function getAllFiles(dir, baseDir = dir) {
		const files = [];
		for (const entry of readdirSync(dir)) {
			// Skip directories we don't need
			if (SKIP_DIRS.includes(entry)) continue;

			const fullPath = join(dir, entry);
			const stat = statSync(fullPath);
			if (stat.isDirectory()) {
				files.push(...getAllFiles(fullPath, baseDir));
			} else {
				const shouldInclude = INCLUDE_EXTENSIONS.some(ext => entry.endsWith(ext)) ||
					entry === '.env';
				if (shouldInclude) {
					const relativePath = relative(baseDir, fullPath);
					files.push({
						path: '/app/' + relativePath,
						content: readFileSync(fullPath, 'utf8'),
					});
				}
			}
		}
		return files;
	}

	function escapeForJS(str) {
		return str.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
	}

	console.log('Bundling Laravel files from laravel-real/...');
	const files = getAllFiles(LARAVEL_DIR);
	console.log(`Found ${files.length} PHP files`);

	// Collect all directories
	const dirs = new Set([
		'/app/storage',
		'/app/storage/app',
		'/app/storage/framework',
		'/app/storage/framework/cache',
		'/app/storage/framework/sessions',
		'/app/storage/framework/views',
		'/app/storage/logs',
		'/app/bootstrap/cache',
	]);

	for (const file of files) {
		const parts = file.path.split('/').slice(0, -1);
		let current = '';
		for (const part of parts) {
			if (part) {
				current += '/' + part;
				dirs.add(current);
			}
		}
	}

	const sortedDirs = [...dirs].sort();

	// Export as Map for O(1) lookup during lazy loading
	const output = `// Auto-generated Laravel bundle (lazy loading optimized)

// File contents map for lazy loading
export const laravelFileMap = new Map([
${files.map(f => `  [${JSON.stringify(f.path)}, \`${escapeForJS(f.content)}\`]`).join(',\n')}
]);

// All directories (sorted for creation order)
export const laravelDirs = ${JSON.stringify(sortedDirs, null, 2)};

// File count for stats
export const fileCount = ${files.length};
`;
	writeFileSync(OUTPUT_FILE, output);
	console.log(`Laravel bundle created (${files.length} files, ${sortedDirs.length} dirs)`);
}

// Path to embedded php-wasm (statically compiled PHP 8.4.1 WASM)
const PHP_WASM_BUILD = join(__dirname, 'php-wasm');

// Plugin to patch php-wasm for Cloudflare Workers
const cfWorkersPlugin = {
	name: 'cf-workers-patch',
	setup(build) {
		// Resolve php-wasm imports to our custom build
		build.onResolve({ filter: /^php-wasm\// }, (args) => {
			const file = args.path.replace('php-wasm/', '');
			return { path: join(PHP_WASM_BUILD, file) };
		});

		// Resolve relative imports from within php-wasm files
		build.onResolve({ filter: /^\.\/(php-worker|OutputBuffer|_Event|fsOps|resolveDependencies|webTransactions|php-tags)\.mjs$/ }, (args) => {
			// Only handle if importing from within php-wasm directory
			if (args.importer.includes('php-wasm-build/packages/php-wasm') || args.importer.includes('php-edge-poc/src')) {
				let fileName = args.path.replace('./', '');
				// Map php-worker.mjs to php8.4-worker.mjs
				if (fileName === 'php-worker.mjs') {
					fileName = 'php8.4-worker.mjs';
				}
				return { path: join(PHP_WASM_BUILD, fileName) };
			}
		});

		// Intercept the main PHP module and patch it
		build.onLoad({ filter: /php8\.4-worker\.mjs$/ }, async (args) => {
			let contents = readFileSync(args.path, 'utf8');

			// 1. Fix import.meta.url usage
			contents = contents.replace(
				/var _scriptName\s*=\s*importMeta\.url;/g,
				'var _scriptName = "https://php-edge.local/php.mjs";'
			);

			// 2. Fix self.location.href
			contents = contents.replace(
				/scriptDirectory\s*=\s*self\.location\.href/g,
				'scriptDirectory = "https://php-edge.local/"'
			);

			// 3. Replace the findWasmBinary function - it has nested braces so match more specifically
			// Original: function findWasmBinary(){if(Module["locateFile"]){...}return new URL(...).href}
			contents = contents.replace(
				/function findWasmBinary\(\)\{if\(Module\["locateFile"\]\)\{var f="php8\.4-worker\.mjs\.wasm";if\(!isDataURI\(f\)\)\{return locateFile\(f,new URL\("php8\.4-worker\.mjs\.wasm",import\.meta\.url\)\.href\)\}return f\}return new URL\("php8\.4-worker\.mjs\.wasm",import\.meta\.url\)\.href\}/,
				'function findWasmBinary() { return "php.wasm"; }'
			);

			// 4. Fix XMLHttpRequest usage - not available in CF Workers
			contents = contents.replace(
				/if\(ENVIRONMENT_IS_WORKER\)\{readBinary=url=>\{var xhr=new XMLHttpRequest[^}]+\}\}/g,
				'if(ENVIRONMENT_IS_WORKER){readBinary=null}'
			);

			// 5. Add polyfills at the top
			const polyfill = `
// CF Workers polyfills
if (typeof globalThis.self === 'undefined') {
	globalThis.self = globalThis;
}
`;
			contents = polyfill + contents;

			return {
				contents,
				loader: 'js',
			};
		});

		// Intercept PhpWorker.mjs to polyfill navigator.locks
		build.onLoad({ filter: /PhpWorker\.mjs$/ }, async (args) => {
			let contents = readFileSync(args.path, 'utf8');

			const polyfill = `
// Polyfill navigator.locks for Cloudflare Workers
if (typeof navigator === 'undefined') {
	globalThis.navigator = {};
}
if (!navigator.locks) {
	navigator.locks = {
		request: async (name, callback) => callback()
	};
}
`;
			return {
				contents: polyfill + contents,
				loader: 'js',
			};
		});

		// Handle .wasm imports - mark as external
		build.onResolve({ filter: /\.wasm$/ }, (args) => {
			return {
				path: args.path,
				external: true,
			};
		});
	},
};

// Plugin to stub Node.js built-ins
const nodeStubsPlugin = {
	name: 'node-stubs',
	setup(build) {
		build.onResolve({ filter: /^fs$/ }, () => ({
			path: 'fs',
			namespace: 'node-stubs',
		}));

		build.onLoad({ filter: /.*/, namespace: 'node-stubs' }, (args) => {
			if (args.path === 'fs') {
				return {
					contents: `
						export const existsSync = () => false;
						export const readFileSync = () => null;
						export default { existsSync, readFileSync };
					`,
					loader: 'js',
				};
			}
		});
	},
};

async function build() {
	try {
		// Bundle Laravel PHP files first
		bundleLaravel();

		// Copy custom WASM directly to dist (not src - to avoid triggering rebuild loops)
		mkdirSync('dist', { recursive: true });
		copyFileSync(
			join(PHP_WASM_BUILD, 'php8.4-worker.mjs.wasm'),
			join(__dirname, 'dist', 'php.wasm')
		);
		console.log('Copied custom WASM to dist/php.wasm');

		await esbuild.build({
			entryPoints: ['src/index.js'],
			bundle: true,
			outfile: 'dist/index.js',
			format: 'esm',
			platform: 'browser',
			target: 'es2022',
			plugins: [cfWorkersPlugin, nodeStubsPlugin],
			external: ['*.wasm'],
			define: {
				'process.env.NODE_ENV': '"production"',
			},
			logLevel: 'info',
		});

		console.log('Build complete!');
	} catch (error) {
		console.error('Build failed:', error);
		process.exit(1);
	}
}

build();
