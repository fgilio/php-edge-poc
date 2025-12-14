# Setup

## Prerequisites

- Node.js 18+
- PHP 8.1+ with Composer (for Laravel dependencies)

## Installation

```bash
# Clone the repository
git clone https://github.com/fgilio/php-edge-poc.git
cd php-edge-poc

# Install Node.js dependencies
npm install

# Install Laravel PHP dependencies
cd laravel-real
composer install --optimize-autoloader --classmap-authoritative
cd ..
```

## Development

```bash
# Build and start local dev server
npm run dev
```

The worker will be available at `http://localhost:8787`.

## Building

```bash
npm run build
```

This will:
1. Bundle Laravel PHP files into JavaScript
2. Patch php-wasm for Cloudflare Workers compatibility
3. Output everything to `dist/`

## Deployment

```bash
npm run deploy
```

Requires Cloudflare account and `wrangler` authentication.

## Project Structure

```
php-edge-poc/
├── src/
│   └── index.js          # Worker entry point with lazy FS loading
├── php-wasm/             # Embedded PHP 8.4.1 WASM (statically compiled)
│   ├── PhpBase.mjs       # PHP WASM wrapper classes
│   ├── php8.4-worker.mjs # Emscripten glue code
│   └── php8.4-worker.mjs.wasm  # PHP binary (~10MB)
├── laravel-real/         # Laravel 12.x installation
│   ├── edge.php          # Custom bootstrap for WASM environment
│   └── vendor/           # (not tracked, run composer install)
├── build.mjs             # Build script with Emscripten patches
├── .generated/           # Generated Laravel bundle (gitignored)
└── dist/                 # Build output (gitignored)
```

## How It Works

1. **Build time**: PHP files are bundled into a JavaScript Map for lazy loading
2. **Runtime**: Worker intercepts Emscripten filesystem operations to load files on-demand
3. **Bootstrap**: `edge.php` manually registers only essential Laravel services
4. **Routing**: Inline route definitions avoid filesystem dependencies during bootstrap

See [README.md](README.md) for the full technical report.
