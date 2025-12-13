<?php

/**
 * API Routes
 *
 * Define your API routes here using Laravel-like syntax.
 */

$router = app()->router();

// Welcome route
$router->get('/', function (Request $request) {
    return [
        'message' => 'Welcome to Laravel on Cloudflare Workers!',
        'php_version' => PHP_VERSION,
        'framework' => 'Micro-Laravel',
        'timestamp' => time(),
    ];
});

// Health check
$router->get('/health', function (Request $request) {
    return [
        'status' => 'healthy',
        'uptime' => 'stateless',
    ];
});

// Echo endpoint - returns whatever you send
$router->post('/echo', function (Request $request) {
    return [
        'received' => $request->all(),
        'method' => $request->method,
        'content_type' => $request->header('content-type'),
    ];
});

// User routes with parameters
$router->get('/users/{id}', function (Request $request, string $id) {
    return [
        'user' => [
            'id' => $id,
            'name' => 'User ' . $id,
            'email' => "user{$id}@example.com",
        ],
    ];
});

// Greeting with name
$router->get('/hello/{name}', function (Request $request, string $name) {
    return [
        'message' => "Hello, {$name}!",
        'timestamp' => date('Y-m-d H:i:s'),
    ];
});

// Calculator example
$router->get('/calculate/{operation}/{a}/{b}', function (Request $request, string $operation, string $a, string $b) {
    $a = (float) $a;
    $b = (float) $b;

    $result = match ($operation) {
        'add' => $a + $b,
        'subtract' => $a - $b,
        'multiply' => $a * $b,
        'divide' => $b !== 0.0 ? $a / $b : 'Error: Division by zero',
        default => 'Unknown operation',
    };

    return [
        'operation' => $operation,
        'a' => $a,
        'b' => $b,
        'result' => $result,
    ];
});

// Info about the environment
$router->get('/info', function (Request $request) {
    return [
        'laravel' => [
            'version' => App::VERSION,
            'variant' => 'Micro-Laravel for Edge',
        ],
        'php' => [
            'version' => PHP_VERSION,
            'sapi' => php_sapi_name(),
            'extensions' => get_loaded_extensions(),
        ],
        'server' => [
            'software' => 'Cloudflare Workers + PHP WASM',
        ],
        'request' => [
            'method' => $request->method,
            'path' => $request->path,
            'query' => $request->query,
            'headers' => $request->headers,
        ],
    ];
});
