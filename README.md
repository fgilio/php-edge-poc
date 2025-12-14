# Running Laravel on Cloudflare Workers: A Technical Exploration

## Introduction

This report documents an experimental attempt to run Laravel, the popular PHP framework, on Cloudflare Workers using WebAssembly. The goal was to explore whether a full-featured PHP framework could operate in an edge computing environment that traditionally supports only JavaScript and WebAssembly, opening possibilities for PHP applications to benefit from edge deployment's low-latency advantages.

## Background and Motivation

Cloudflare Workers represent a new paradigm in web application deployment. Unlike traditional server-based hosting, Workers execute code at the edge—in data centers distributed globally, close to end users. This architecture dramatically reduces latency for users worldwide. However, Workers have historically been limited to JavaScript and WASM runtimes, excluding the vast ecosystem of PHP applications that power a significant portion of the web.

PHP compiled to WebAssembly (php-wasm) has emerged as a potential bridge. Projects like WordPress Playground have demonstrated that PHP can run in browsers via WASM, suggesting the same approach might work in Workers. Laravel, being the most popular PHP framework, represented an ambitious but valuable target for this experiment.

## Technical Approach

### Phase 1: Getting PHP Running on Workers

The first challenge was simply executing PHP code within a Cloudflare Worker. We used the php-wasm project, which compiles PHP to WebAssembly using Emscripten. However, the npm-distributed version proved incompatible with Workers due to its use of dynamic linking (WASM modules loading other WASM modules at runtime), which Workers don't support.

The solution required building a custom PHP WASM binary with static linking. This eliminated external dependencies but increased the binary size to approximately 10MB. Even with static linking, several incompatibilities remained between Emscripten's generated JavaScript glue code and the Workers runtime:

- **import.meta.url**: Emscripten uses this to locate the WASM file, but Workers handle module resolution differently. We patched this to return a fixed URL.

- **WebAssembly.compile()**: Workers require WASM modules to be pre-compiled at deployment time, not runtime. We modified the instantiation to use a pre-compiled module import.

- **navigator.locks**: The Web Locks API isn't available in Workers. We implemented a no-op polyfill since our use case didn't require actual locking.

- **XMLHttpRequest**: Not available in Workers. We stubbed this out since file loading would be handled differently.

### Phase 2: Integrating Laravel

With PHP operational, integrating Laravel presented its own challenges. A standard Laravel installation includes nearly 5,000 PHP files and expects filesystem access, environment variables, and various PHP extensions. The stateless nature of Workers—where each request potentially runs in a fresh isolate—conflicted with Laravel's assumptions about persistent state.

Our initial approach attempted to use Laravel's standard HTTP kernel with its full bootstrap process. This failed because the bootstrap sequence tries to load configuration from files, set up logging, and perform other operations that assume a traditional server environment. The exception handling system, in particular, created circular dependencies when errors occurred before the configuration was fully loaded.

The working solution involved creating a custom entry point (`edge.php`) that manually bootstraps only the essential Laravel components:

```php
$app = new \Illuminate\Foundation\Application(__DIR__);
\Illuminate\Support\Facades\Facade::setFacadeApplication($app);

// Manually register only required services
$app->singleton('config', fn() => new Repository([...]));
$app->singleton('router', fn($app) => new Router($app['events'], $app));
$app->singleton('events', fn($app) => new Dispatcher($app));
```

This approach bypasses Laravel's standard service provider system, which attempts to register dozens of services, many of which are unnecessary for a stateless API or incompatible with the WASM environment. Routes are defined inline rather than loaded from files, avoiding filesystem dependencies during the critical bootstrap phase.

### Phase 3: Bundling PHP Files

PHP files needed to be accessible to the WASM runtime. Since Workers don't have a traditional filesystem, we bundled all PHP files into JavaScript at build time:

```javascript
export const laravelFileMap = new Map([
  ["/app/vendor/autoload.php", `<?php ...`],
  // ... 4,968 files total
]);
```

At runtime, these files are written into Emscripten's in-memory filesystem (MEMFS), making them accessible to PHP's `require` and `include` statements.

### Phase 4: Performance Optimization

Initial testing revealed poor performance: approximately 1.2 seconds per request locally. Analysis showed that writing nearly 5,000 files into MEMFS at startup was the primary bottleneck. Most requests only needed a small fraction of these files.

We implemented lazy file loading by patching Emscripten's filesystem operations:

```javascript
const ensureFileLoaded = (path) => {
  if (FS.analyzePath(path).exists) return true;
  if (laravelFileMap.has(path)) {
    const content = laravelFileMap.get(path);
    FS.createDataFile(parentPath, fileName, content, true, true, false);
    return true;
  }
  return false;
};

FS.open = function(path, flags, mode) {
  ensureFileLoaded(path);
  return originalOpen(path, flags, mode);
};
```

This reduced local cold start from ~1,200ms to ~400ms, with only 142 files being loaded for a typical request instead of 4,968.

## Findings

### What Worked

1. **PHP execution**: PHP 8.4.1 runs correctly in Workers via WASM. Basic PHP functionality, including classes, closures, and the standard library, operates as expected.

2. **Laravel components**: Core Laravel components—the container, router, request/response handling, and JSON responses—function correctly when manually bootstrapped.

3. **Routing**: Laravel's router, including parameter extraction and closure-based handlers, works without modification.

4. **Lazy loading**: The filesystem interception approach successfully deferred file loading, significantly improving local cold start performance.

### What Didn't Work as Expected

1. **Production cold starts**: Despite lazy loading optimizations, production cold starts remained around 0.8-1.2 seconds. The bottleneck shifted from PHP file loading to JavaScript bundle parsing (~20MB) and WASM instantiation (~10MB). Cloudflare appears to recycle isolates frequently for heavy workers, causing repeated cold starts.

2. **Full Laravel bootstrap**: Laravel's standard bootstrap process proved incompatible with the WASM environment. The framework's expectation of filesystem-based configuration, environment variables loaded from `.env` files, and certain PHP extensions required significant workarounds.

3. **Warm instance reuse**: While Workers can reuse isolates between requests, the heavy resource requirements of our worker appear to cause frequent recycling, negating the benefits of instance caching.

### Performance Summary

| Environment | Cold Start | Warm Request |
|-------------|------------|--------------|
| Local (wrangler dev) | ~400ms | 4-8ms |
| Production | ~800-1200ms | ~800-1200ms* |

*Production showed no consistent warm request benefit, suggesting isolate recycling between most requests.

## Limitations

Several factors limit the practical applicability of this approach:

1. **Bundle size**: The combined JavaScript (~20MB) and WASM (~10MB) bundle is large by serverless standards, contributing to cold start latency and potentially increased costs.

2. **No database**: Without database connectivity, applications are limited to stateless APIs or would require external API calls for persistence.

3. **No filesystem persistence**: Each request starts with a fresh in-memory filesystem. File uploads, caching to disk, and similar features won't work.

4. **Limited PHP extensions**: The WASM build includes only core PHP extensions. Features requiring extensions like GD, ImageMagick, or specialized database drivers are unavailable.

5. **Cold start overhead**: The consistent ~1 second cold start makes this unsuitable for latency-sensitive applications unless combined with keep-alive mechanisms.

## Conclusions

This experiment demonstrates that running Laravel on Cloudflare Workers is technically feasible but comes with significant trade-offs. The approach works well for scenarios where:

- Cold start latency of ~1 second is acceptable
- The application is stateless and API-focused
- No database or filesystem persistence is required
- The edge deployment benefits outweigh the performance costs

For production use, additional work would be needed:

1. **Durable Objects**: Using Cloudflare's Durable Objects could maintain a persistent PHP instance, eliminating cold starts for subsequent requests.

2. **Bundle optimization**: Aggressive tree-shaking of unused Laravel components and vendor packages could reduce bundle size.

3. **Response caching**: Implementing Cloudflare's Cache API for cacheable responses would provide instant responses for repeated requests.

4. **Pre-warming**: Scheduled triggers (cron) could keep isolates warm, though this adds operational complexity.

The experiment validates the concept while highlighting that "running Laravel on the edge" requires careful consideration of whether the benefits justify the constraints. For simple, stateless PHP APIs where global distribution matters more than raw performance, this approach offers a novel deployment option. For applications requiring full Laravel functionality, traditional hosting remains more practical.

## Technical Artifacts

The implementation is available as a proof-of-concept with the following structure:

- `build.mjs`: Build script with Emscripten patches and PHP file bundling
- `src/index.js`: Worker entry point with lazy filesystem loading
- `laravel-real/edge.php`: Custom Laravel bootstrap for WASM
- `laravel-real/`: Stripped Laravel 12.42.0 installation

The worker is deployed at: https://php-edge-poc.fgilio.workers.dev

---

*This report documents work conducted in December 2025 exploring the intersection of PHP, WebAssembly, and edge computing.*
