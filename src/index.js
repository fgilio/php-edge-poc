import { PhpBase } from 'php-wasm/PhpBase.mjs';
import PhpBinary from './php-worker.mjs';
import phpWasm from './php.wasm';
import { laravelFileMap, laravelDirs, fileCount } from '../.generated/laravel-bundle.js';

let php = null;
let fsInitialized = false;
let lazyFsInstalled = false;
let filesLoadedCount = 0;

async function getPhp() {
	if (!php) {
		console.log('[php-edge] Creating PHP instance...');

		const phpBinLoader = Promise.resolve({ default: PhpBinary });

		php = new PhpBase(phpBinLoader, {
			autoTransaction: false,
			instantiateWasm: (imports, successCallback) => {
				console.log('[php-edge] instantiateWasm called');
				WebAssembly.instantiate(phpWasm, imports)
					.then((instance) => {
						console.log('[php-edge] WASM instantiated');
						successCallback(instance);
					})
					.catch((err) => {
						console.error('[php-edge] WASM instantiation error:', err);
					});
				return {};
			},
		});

		console.log('[php-edge] Waiting for PHP binary...');
		await php.binary;
		console.log('[php-edge] PHP ready!');
	}
	return php;
}

/**
 * Install lazy filesystem hooks on Emscripten's FS.
 * When PHP tries to read a file that doesn't exist, we check our map and load it.
 */
function installLazyFs(phpModule) {
	if (lazyFsInstalled) return;

	const FS = phpModule.FS;
	const originalOpen = FS.open.bind(FS);
	const originalStat = FS.stat.bind(FS);
	const originalLstat = FS.lstat.bind(FS);

	// Track files being loaded to prevent recursion
	const loadingFiles = new Set();

	// Helper to ensure a file is loaded (uses low-level FS ops to avoid recursion)
	const ensureFileLoaded = (path) => {
		// Prevent recursion
		if (loadingFiles.has(path)) return true;

		// Check if file exists in WASM FS
		try {
			const info = FS.analyzePath(path);
			if (info.exists) return true;
		} catch (e) {
			// File doesn't exist, check our map
		}

		// Check our lazy map
		if (laravelFileMap.has(path)) {
			loadingFiles.add(path);
			try {
				const content = laravelFileMap.get(path);
				// Use createDataFile which is lower-level and doesn't trigger our hooks
				const parentPath = path.substring(0, path.lastIndexOf('/')) || '/';
				const fileName = path.substring(path.lastIndexOf('/') + 1);
				FS.createDataFile(parentPath, fileName, content, true, true, false);
				filesLoadedCount++;
			} finally {
				loadingFiles.delete(path);
			}
			return true;
		}

		return false;
	};

	// Patch open (used by fopen, include, require)
	FS.open = function(path, flags, mode) {
		ensureFileLoaded(path);
		return originalOpen(path, flags, mode);
	};

	// Patch stat (used to check file existence)
	FS.stat = function(path) {
		ensureFileLoaded(path);
		return originalStat(path);
	};

	// Patch lstat
	FS.lstat = function(path) {
		ensureFileLoaded(path);
		return originalLstat(path);
	};

	lazyFsInstalled = true;
	console.log('[php-edge] Lazy FS installed');
}

/**
 * Initialize the filesystem structure (directories only, no file contents).
 */
async function initializeFs(phpInstance) {
	if (fsInitialized) return;

	const startTime = Date.now();
	console.log('[php-edge] Initializing filesystem...');
	const phpModule = await phpInstance.binary;

	// Create all directories
	for (const dir of laravelDirs) {
		try {
			if (!phpModule.FS.analyzePath(dir).exists) {
				phpModule.FS.mkdir(dir);
			}
		} catch (e) {
			// Directory might already exist
		}
	}

	// Install lazy loading hooks
	installLazyFs(phpModule);

	fsInitialized = true;
	const elapsed = Date.now() - startTime;
	console.log(`[php-edge] FS initialized in ${elapsed}ms (${laravelDirs.length} dirs, ${fileCount} files available for lazy load)`);
}

function escapePhpString(str) {
	return str
		.replace(/\\/g, '\\\\')
		.replace(/'/g, "\\'")
		.replace(/\n/g, '\\n')
		.replace(/\r/g, '\\r');
}

async function handleLaravelRequest(request) {
	const phpInstance = await getPhp();
	await initializeFs(phpInstance);

	// Reset file load counter for this request
	const filesLoadedBefore = filesLoadedCount;

	const url = new URL(request.url);

	// Collect headers
	const headers = {};
	request.headers.forEach((value, key) => {
		headers[key.toLowerCase()] = value;
	});

	// Get request body for POST/PUT/PATCH
	let body = '';
	if (['POST', 'PUT', 'PATCH'].includes(request.method)) {
		try {
			body = await request.text();
		} catch (e) {
			body = '';
		}
	}

	// Build request data as JSON
	const requestData = {
		method: request.method,
		path: url.pathname,
		query: url.search,
		headers: headers,
		body: body,
	};

	// PHP code to run Laravel via edge entry point
	const phpCode = `<?php
		// Set the request JSON for the edge entry point
		$requestJson = '${escapePhpString(JSON.stringify(requestData))}';

		// Run the edge entry point
		require '/app/edge.php';
	`;

	let output = '';
	const outputHandler = (event) => {
		output += event.detail.join('');
	};

	phpInstance.addEventListener('output', outputHandler);

	try {
		await phpInstance.run(phpCode);
	} finally {
		phpInstance.removeEventListener('output', outputHandler);
	}

	const filesLoadedThisRequest = filesLoadedCount - filesLoadedBefore;
	if (filesLoadedThisRequest > 0) {
		console.log(`[php-edge] Lazy loaded ${filesLoadedThisRequest} files for this request (total: ${filesLoadedCount}/${fileCount})`);
	}

	// Parse the response
	let responseData;
	try {
		responseData = JSON.parse(output);
	} catch (e) {
		// If parsing fails, return raw output as error
		return new Response(JSON.stringify({
			error: 'Failed to parse PHP response',
			raw: output,
		}), {
			status: 500,
			headers: { 'Content-Type': 'application/json' },
		});
	}

	// Build the response
	const responseHeaders = new Headers();
	if (responseData.headers) {
		for (const [key, value] of Object.entries(responseData.headers)) {
			responseHeaders.set(key, value);
		}
	}

	return new Response(responseData.body, {
		status: responseData.status || 200,
		headers: responseHeaders,
	});
}

export default {
	async fetch(request, env, ctx) {
		try {
			return await handleLaravelRequest(request);
		} catch (error) {
			console.error('[php-edge] Error:', error);
			return new Response(JSON.stringify({
				error: error.message,
				stack: error.stack
			}), {
				status: 500,
				headers: { 'Content-Type': 'application/json' },
			});
		}
	},
};
