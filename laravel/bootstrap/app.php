<?php

/**
 * Micro-Laravel for Cloudflare Workers
 *
 * A minimal Laravel-like framework that runs in WASM.
 * Supports basic routing, request/response, and JSON APIs.
 *
 * All class and function definitions are guarded against redeclaration
 * to support multiple requests in the same PHP instance.
 */

if (!class_exists('Request')) {
    class Request
    {
        public string $method;
        public string $path;
        public string $query;
        public array $headers;
        public string $body;
        public array $input;

        public function __construct(array $data)
        {
            $this->method = $data['method'] ?? 'GET';
            $this->path = $data['path'] ?? '/';
            $this->query = $data['query'] ?? '';
            $this->headers = $data['headers'] ?? [];
            $this->body = $data['body'] ?? '';

            // Parse input from query string or body
            parse_str(ltrim($this->query, '?'), $queryParams);
            $bodyParams = json_decode($this->body, true) ?? [];
            $this->input = array_merge($queryParams, $bodyParams);
        }

        public function input(string $key, $default = null)
        {
            return $this->input[$key] ?? $default;
        }

        public function all(): array
        {
            return $this->input;
        }

        public function header(string $key, $default = null): ?string
        {
            return $this->headers[strtolower($key)] ?? $default;
        }

        public function isMethod(string $method): bool
        {
            return strtoupper($this->method) === strtoupper($method);
        }
    }
}

if (!class_exists('Response')) {
    class Response
    {
        protected int $status = 200;
        protected array $headers = [];
        protected string $content = '';

        public function status(int $code): self
        {
            $this->status = $code;
            return $this;
        }

        public function header(string $key, string $value): self
        {
            $this->headers[$key] = $value;
            return $this;
        }

        public function json($data, int $status = 200): self
        {
            $this->status = $status;
            $this->headers['Content-Type'] = 'application/json';
            $this->content = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
            return $this;
        }

        public function html(string $content, int $status = 200): self
        {
            $this->status = $status;
            $this->headers['Content-Type'] = 'text/html; charset=utf-8';
            $this->content = $content;
            return $this;
        }

        public function text(string $content, int $status = 200): self
        {
            $this->status = $status;
            $this->headers['Content-Type'] = 'text/plain; charset=utf-8';
            $this->content = $content;
            return $this;
        }

        public function toArray(): array
        {
            return [
                'status' => $this->status,
                'headers' => $this->headers,
                'body' => $this->content,
            ];
        }
    }
}

if (!class_exists('Router')) {
    class Router
    {
        protected array $routes = [];

        public function get(string $path, $handler): self
        {
            return $this->addRoute('GET', $path, $handler);
        }

        public function post(string $path, $handler): self
        {
            return $this->addRoute('POST', $path, $handler);
        }

        public function put(string $path, $handler): self
        {
            return $this->addRoute('PUT', $path, $handler);
        }

        public function delete(string $path, $handler): self
        {
            return $this->addRoute('DELETE', $path, $handler);
        }

        public function any(string $path, $handler): self
        {
            foreach (['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as $method) {
                $this->addRoute($method, $path, $handler);
            }
            return $this;
        }

        protected function addRoute(string $method, string $path, $handler): self
        {
            $this->routes[] = [
                'method' => strtoupper($method),
                'path' => $path,
                'handler' => $handler,
            ];
            return $this;
        }

        public function dispatch(Request $request): Response
        {
            foreach ($this->routes as $route) {
                if ($route['method'] !== strtoupper($request->method)) {
                    continue;
                }

                $params = $this->matchPath($route['path'], $request->path);
                if ($params !== false) {
                    return $this->callHandler($route['handler'], $request, $params);
                }
            }

            // 404 Not Found
            return (new Response())->json([
                'error' => 'Not Found',
                'path' => $request->path,
            ], 404);
        }

        protected function matchPath(string $pattern, string $path): array|false
        {
            // Convert Laravel-style {param} to regex
            $regex = preg_replace('/\{([^}]+)\}/', '(?P<$1>[^/]+)', $pattern);
            $regex = '#^' . $regex . '$#';

            if (preg_match($regex, $path, $matches)) {
                return array_filter($matches, 'is_string', ARRAY_FILTER_USE_KEY);
            }

            return false;
        }

        protected function callHandler($handler, Request $request, array $params): Response
        {
            // If handler is a closure
            if ($handler instanceof Closure) {
                $result = $handler($request, ...array_values($params));
            }
            // If handler is [Controller::class, 'method']
            elseif (is_array($handler)) {
                [$class, $method] = $handler;
                $controller = new $class();
                $result = $controller->$method($request, ...array_values($params));
            }
            // If handler is 'Controller@method'
            elseif (is_string($handler) && str_contains($handler, '@')) {
                [$class, $method] = explode('@', $handler);
                $controller = new $class();
                $result = $controller->$method($request, ...array_values($params));
            }
            else {
                throw new Exception('Invalid route handler');
            }

            // Normalize response
            if ($result instanceof Response) {
                return $result;
            }
            if (is_array($result)) {
                return (new Response())->json($result);
            }
            if (is_string($result)) {
                return (new Response())->html($result);
            }

            return (new Response())->json($result);
        }
    }
}

if (!class_exists('App')) {
    class App
    {
        public const VERSION = '0.1.0-edge';

        protected static ?App $instance = null;
        protected Router $router;
        protected array $config = [];
        protected bool $routesLoaded = false;

        public function __construct()
        {
            $this->router = new Router();
            self::$instance = $this;
        }

        public static function getInstance(): App
        {
            if (!self::$instance) {
                self::$instance = new App();
            }
            return self::$instance;
        }

        public function router(): Router
        {
            return $this->router;
        }

        public function config(string $key, $default = null)
        {
            return $this->config[$key] ?? $default;
        }

        public function setConfig(array $config): void
        {
            $this->config = array_merge($this->config, $config);
        }

        public function loadRoutes(): void
        {
            if ($this->routesLoaded) {
                return;
            }

            // Load routes
            if (file_exists('/app/routes/web.php')) {
                require '/app/routes/web.php';
            }
            if (file_exists('/app/routes/api.php')) {
                require '/app/routes/api.php';
            }

            $this->routesLoaded = true;
        }

        public function handle(array $requestData): array
        {
            $this->loadRoutes();
            $request = new Request($requestData);
            $response = $this->router->dispatch($request);
            return $response->toArray();
        }
    }
}

// Helper functions (Laravel-style) - guarded against redeclaration
if (!function_exists('app')) {
    function app(): App
    {
        return App::getInstance();
    }
}

if (!function_exists('response')) {
    function response(): Response
    {
        return new Response();
    }
}

// Return the app singleton
return App::getInstance();
