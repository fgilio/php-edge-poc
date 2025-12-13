<?php

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

// Welcome route
Route::get('/', function () {
    return response()->json([
        'message' => 'Welcome to Laravel on Cloudflare Workers!',
        'php_version' => PHP_VERSION,
        'framework' => 'Laravel',
        'laravel_version' => app()->version(),
        'timestamp' => time(),
    ]);
});

// Health check
Route::get('/health', function () {
    return response()->json([
        'status' => 'healthy',
        'uptime' => 'stateless',
    ]);
});

// Echo endpoint
Route::post('/echo', function (Request $request) {
    return response()->json([
        'received' => $request->all(),
        'method' => $request->method(),
        'content_type' => $request->header('content-type'),
    ]);
});

// User routes with parameters
Route::get('/users/{id}', function (Request $request, string $id) {
    return response()->json([
        'user' => [
            'id' => $id,
            'name' => 'User ' . $id,
            'email' => "user{$id}@example.com",
        ],
    ]);
});

// Greeting with name
Route::get('/hello/{name}', function (Request $request, string $name) {
    return response()->json([
        'message' => "Hello, {$name}!",
        'timestamp' => date('Y-m-d H:i:s'),
    ]);
});

// Calculator example
Route::get('/calculate/{operation}/{a}/{b}', function (Request $request, string $operation, string $a, string $b) {
    $a = (float) $a;
    $b = (float) $b;

    $result = match ($operation) {
        'add' => $a + $b,
        'subtract' => $a - $b,
        'multiply' => $a * $b,
        'divide' => $b !== 0.0 ? $a / $b : 'Error: Division by zero',
        default => 'Unknown operation',
    };

    return response()->json([
        'operation' => $operation,
        'a' => $a,
        'b' => $b,
        'result' => $result,
    ]);
});

// Info about the environment
Route::get('/info', function (Request $request) {
    return response()->json([
        'laravel' => [
            'version' => app()->version(),
            'variant' => 'Laravel on Cloudflare Workers',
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
            'method' => $request->method(),
            'path' => $request->path(),
            'query' => $request->query(),
            'headers' => $request->headers->all(),
        ],
    ]);
});
