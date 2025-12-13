import { PhpBase } from 'php-wasm/PhpBase.mjs';
import PhpBinary from './php-worker.mjs';
import phpWasm from './php.wasm';
import { laravelFiles, laravelDirs } from '../.generated/laravel-bundle.js';

let php = null;
let filesLoaded = false;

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

async function loadLaravelFiles(phpInstance) {
	if (filesLoaded) return;

	console.log('[php-edge] Loading Laravel files...');
	const phpModule = await phpInstance.binary;

	// Create required directories first
	for (const dir of laravelDirs) {
		try {
			if (!phpModule.FS.analyzePath(dir).exists) {
				phpModule.FS.mkdir(dir);
				console.log('[php-edge] Created dir:', dir);
			}
		} catch (e) {
			// Directory might already exist
		}
	}

	// Create directory structure from files
	const dirs = new Set();
	for (const file of laravelFiles) {
		const parts = file.path.split('/').slice(0, -1);
		let current = '';
		for (const part of parts) {
			if (part) {
				current += '/' + part;
				dirs.add(current);
			}
		}
	}

	// Create directories
	for (const dir of [...dirs].sort()) {
		try {
			if (!phpModule.FS.analyzePath(dir).exists) {
				phpModule.FS.mkdir(dir);
				console.log('[php-edge] Created dir:', dir);
			}
		} catch (e) {
			// Directory might already exist
		}
	}

	// Write files
	for (const file of laravelFiles) {
		try {
			phpModule.FS.writeFile(file.path, file.content, { encoding: 'utf8' });
			console.log('[php-edge] Wrote file:', file.path);
		} catch (e) {
			console.error('[php-edge] Failed to write file:', file.path, e);
		}
	}

	filesLoaded = true;
	console.log('[php-edge] Laravel files loaded');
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
	await loadLaravelFiles(phpInstance);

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
