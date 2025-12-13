// Shim to fix php-wasm's import.meta.url issue in Cloudflare Workers
// The php-wasm module uses import.meta.url to locate the WASM file,
// which doesn't work correctly in Workers. We patch the globals before loading.

import phpWasm from 'php-wasm/php-worker.mjs.wasm';

// Create a fake URL for the script directory that php-wasm expects
const fakeScriptDir = 'https://php-wasm.local/';

// Store original import.meta if it exists
const origMeta = import.meta;

// We need to load php-worker.mjs manually and configure it
export async function createPhpInstance() {
	// The wasmBinary needs to be an ArrayBuffer for Emscripten
	// CF Workers imports .wasm as WebAssembly.Module, not ArrayBuffer
	// So we need to work around this differently

	// Configure php settings globally before instantiation
	globalThis.phpSettings = globalThis.phpSettings || {};

	// Provide locateFile to return blank (we'll handle WASM loading ourselves)
	globalThis.phpSettings.locateFile = (path) => {
		// Return the path as-is, but we'll intercept the actual loading
		console.log('locateFile called with:', path);
		return path;
	};

	// Import the PhpWorker class
	const { PhpWorker } = await import('php-wasm/PhpWorker.mjs');

	// Create instance
	const php = new PhpWorker({
		// Pass pre-compiled WASM module
		instantiateWasm: (imports, successCallback) => {
			WebAssembly.instantiate(phpWasm, imports)
				.then(instance => {
					successCallback(instance);
				});
			return {}; // Return empty exports, real ones come async
		}
	});

	await php.binary;
	return php;
}
