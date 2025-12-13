<?php

/**
 * Laravel Edge Entry Point
 *
 * Manually bootstraps Laravel for WASM environment.
 */

try {
    error_reporting(E_ALL);
    if (!defined('LARAVEL_START')) {
        define('LARAVEL_START', microtime(true));
    }

    // Register the Composer autoloader
    require __DIR__ . '/vendor/autoload.php';

    // Set environment variables that would normally come from .env
    $_ENV['APP_NAME'] = 'Laravel Edge';
    $_ENV['APP_ENV'] = 'production';
    $_ENV['APP_KEY'] = 'base64:spgjXHQMA9MBIkiHCaTQS2HW7CEZIkbXE9mqco1QQas=';
    $_ENV['APP_DEBUG'] = 'false';
    $_ENV['APP_URL'] = 'https://php-edge-poc.fgilio.workers.dev';
    $_ENV['CACHE_STORE'] = 'array';
    $_ENV['SESSION_DRIVER'] = 'array';
    $_ENV['LOG_CHANNEL'] = 'stderr';
    $_ENV['LOG_LEVEL'] = 'error';

    $_SERVER = array_merge($_SERVER ?? [], $_ENV);

    // Parse request data
    $requestData = json_decode($requestJson ?? '{}', true);

    // Create the application
    $app = new \Illuminate\Foundation\Application(__DIR__);

    // Set the facade root
    \Illuminate\Support\Facades\Facade::setFacadeApplication($app);

    // Register the HTTP kernel
    $app->singleton(
        \Illuminate\Contracts\Http\Kernel::class,
        \Illuminate\Foundation\Http\Kernel::class
    );

    // Register exception handler
    $app->singleton(
        \Illuminate\Contracts\Debug\ExceptionHandler::class,
        \Illuminate\Foundation\Exceptions\Handler::class
    );

    // Manually register config repository
    $app->singleton('config', function () {
        $items = [
            'app' => [
                'name' => 'Laravel Edge',
                'env' => 'production',
                'debug' => false,
                'url' => 'https://php-edge-poc.fgilio.workers.dev',
                'timezone' => 'UTC',
                'locale' => 'en',
                'fallback_locale' => 'en',
                'key' => 'base64:spgjXHQMA9MBIkiHCaTQS2HW7CEZIkbXE9mqco1QQas=',
                'cipher' => 'AES-256-CBC',
            ],
            'cache' => [
                'default' => 'array',
                'stores' => [
                    'array' => ['driver' => 'array', 'serialize' => false],
                ],
            ],
            'session' => [
                'driver' => 'array',
                'lifetime' => 120,
            ],
            'logging' => [
                'default' => 'stderr',
                'channels' => [
                    'stderr' => ['driver' => 'monolog', 'handler' => \Monolog\Handler\StreamHandler::class, 'with' => ['stream' => 'php://stderr']],
                ],
            ],
            'view' => [
                'paths' => [__DIR__ . '/resources/views'],
                'compiled' => __DIR__ . '/storage/framework/views',
            ],
        ];
        return new \Illuminate\Config\Repository($items);
    });

    // Register the router
    $app->singleton('router', function ($app) {
        return new \Illuminate\Routing\Router($app['events'], $app);
    });

    // Register events
    $app->singleton('events', function ($app) {
        return new \Illuminate\Events\Dispatcher($app);
    });

    // Register request
    $app->singleton('request', function () use ($requestData) {
        $method = strtoupper($requestData['method'] ?? 'GET');
        $uri = $requestData['path'] ?? '/';
        $query = [];

        if (!empty($requestData['query'])) {
            parse_str(ltrim($requestData['query'], '?'), $query);
        }

        $server = [
            'REQUEST_METHOD' => $method,
            'REQUEST_URI' => $uri,
            'SCRIPT_NAME' => '/edge.php',
            'SERVER_NAME' => 'edge.local',
            'SERVER_PORT' => 443,
            'HTTPS' => 'on',
        ];

        foreach ($requestData['headers'] ?? [] as $key => $value) {
            $server['HTTP_' . strtoupper(str_replace('-', '_', $key))] = $value;
        }

        $content = $requestData['body'] ?? null;
        return \Illuminate\Http\Request::create($uri, $method, $query, [], [], $server, $content);
    });

    // Register URL generator
    $app->singleton('url', function ($app) {
        $routes = $app['router']->getRoutes();
        $url = new \Illuminate\Routing\UrlGenerator($routes, $app['request']);
        return $url;
    });

    // Register redirect
    $app->singleton('redirect', function ($app) {
        $redirector = new \Illuminate\Routing\Redirector($app['url']);
        return $redirector;
    });

    // Register the routes
    $router = $app['router'];

    // Helper function to create JSON responses
    $json = fn($data) => new \Illuminate\Http\JsonResponse($data);

    // Define routes inline
    $router->get('/', function () use ($app, $json) {
        return $json([
            'message' => 'Welcome to Laravel on Cloudflare Workers!',
            'php_version' => PHP_VERSION,
            'framework' => 'Laravel',
            'laravel_version' => $app->version(),
            'timestamp' => time(),
        ]);
    });

    $router->get('/health', function () use ($json) {
        return $json([
            'status' => 'healthy',
            'uptime' => 'stateless',
        ]);
    });

    $router->get('/info', function () use ($app, $json) {
        return $json([
            'laravel' => [
                'version' => $app->version(),
                'variant' => 'Laravel on Cloudflare Workers',
            ],
            'php' => [
                'version' => PHP_VERSION,
                'sapi' => php_sapi_name(),
            ],
            'server' => [
                'software' => 'Cloudflare Workers + PHP WASM',
            ],
        ]);
    });

    $router->get('/users/{id}', function ($id) use ($json) {
        return $json([
            'user' => [
                'id' => $id,
                'name' => 'User ' . $id,
                'email' => "user{$id}@example.com",
            ],
        ]);
    });

    $router->get('/hello/{name}', function ($name) use ($json) {
        return $json([
            'message' => "Hello, {$name}!",
            'timestamp' => date('Y-m-d H:i:s'),
        ]);
    });

    $router->get('/calculate/{operation}/{a}/{b}', function ($operation, $a, $b) use ($json) {
        $a = (float) $a;
        $b = (float) $b;

        $result = match ($operation) {
            'add' => $a + $b,
            'subtract' => $a - $b,
            'multiply' => $a * $b,
            'divide' => $b !== 0.0 ? $a / $b : 'Error: Division by zero',
            default => 'Unknown operation',
        };

        return $json([
            'operation' => $operation,
            'a' => $a,
            'b' => $b,
            'result' => $result,
        ]);
    });

    // Handle the request through the router
    $request = $app['request'];
    $response = $router->dispatch($request);

    // Prepare response
    if ($response instanceof \Illuminate\Http\JsonResponse || $response instanceof \Illuminate\Http\Response) {
        $response->prepare($request);
    }

    // Get response data
    $headers = [];
    foreach ($response->headers->all() as $key => $values) {
        $headers[$key] = implode(', ', $values);
    }

    echo json_encode([
        'status' => $response->getStatusCode(),
        'headers' => $headers,
        'body' => $response->getContent(),
    ]);

} catch (Throwable $e) {
    echo json_encode([
        'status' => 500,
        'headers' => ['Content-Type' => 'application/json'],
        'body' => json_encode([
            'error' => $e->getMessage(),
            'file' => $e->getFile(),
            'line' => $e->getLine(),
            'class' => get_class($e),
        ]),
    ]);
}
