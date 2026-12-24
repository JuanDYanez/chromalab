<?php
header('Content-Type: application/json; charset=utf-8');

function reply(int $code, ?string $error = null): void {
    http_response_code($code);
    echo json_encode($error ? ['success' => false, 'error' => $error] : ['success' => true]);
    exit;
}
function field(string $k): string {
    return is_string($_POST[$k] ?? null) ? trim($_POST[$k]) : '';
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') reply(405, 'Método no permitido.');
if (field('_gotcha') !== '') reply(200);

$name = field('name'); $email = field('email'); $phone = field('phone'); $message = field('message');
if ($name === '' || $message === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) reply(422, 'Revisa los campos del formulario.');
if (strlen($name) > 120 || strlen($email) > 190 || strlen($phone) > 40 || strlen($message) > 5000) reply(422, 'Algún campo es demasiado largo.');

try {
    $c = require __DIR__ . '/config.php';
    $db = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    $q = $db->prepare('SELECT COUNT(*) FROM leads WHERE ip = ? AND created_at > NOW() - INTERVAL 1 MINUTE');
    $q->execute([$ip]);
    if ($q->fetchColumn() >= 5) reply(429, 'Demasiados envíos. Intenta en un minuto.');
    $db->prepare('INSERT INTO leads (name, email, phone, message, ip) VALUES (?, ?, ?, ?, ?)')
       ->execute([$name, $email, $phone, $message, $ip]);
} catch (Throwable $e) {
    error_log($e->getMessage());
    reply(500, 'No pudimos enviar tu mensaje. Escríbenos por WhatsApp.');
}
if (!empty($c['notify'])) {
    @mail($c['notify'], 'Nuevo contacto desde la web', "$name\n$email\n$phone\n\n$message", "Reply-To: $email\r\nContent-Type: text/plain; charset=utf-8");
}
reply(200);
