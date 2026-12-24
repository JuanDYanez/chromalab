<?php
header('Content-Type: application/json; charset=utf-8');
const DESTINO = 'contacto@chromalaboratoriodental.com';
const REMITENTE = 'contacto@chromalaboratoriodental.com'; // debe ser un buzón de tu dominio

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

$name = preg_replace('/[\r\n]+/', ' ', field('name'));
$email = field('email'); $phone = field('phone'); $message = field('message');
if ($name === '' || $message === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) reply(422, 'Revisa los campos del formulario.');
if (strlen($name) > 120 || strlen($email) > 190 || strlen($phone) > 40 || strlen($message) > 5000) reply(422, 'Algún campo es demasiado largo.');

// Máximo 5 envíos por minuto desde la misma IP
$log = sys_get_temp_dir() . '/chroma_' . md5($_SERVER['REMOTE_ADDR'] ?? '');
$recent = array_filter(is_file($log) ? explode("\n", file_get_contents($log)) : [], fn($t) => (int)$t > time() - 60);
if (count($recent) >= 5) reply(429, 'Demasiados envíos. Intenta en un minuto.');
$recent[] = time();
file_put_contents($log, implode("\n", $recent), LOCK_EX);

$body = "NUEVO MENSAJE DESDE LA WEB\n\n"
      . "Nombre:   $name\n"
      . "Correo:   $email\n"
      . "Teléfono: " . ($phone ?: 'No indicado') . "\n"
      . "Fecha:    " . (new DateTime('now', new DateTimeZone('America/Bogota')))->format('d/m/Y H:i') . "\n\n"
      . "Mensaje:\n$message\n";
$headers = "From: Web Chroma <" . REMITENTE . ">\r\nReply-To: $email\r\nContent-Type: text/plain; charset=utf-8";
$subject = '=?UTF-8?B?' . base64_encode("Contacto web: $name") . '?=';

if (!mail(DESTINO, $subject, $body, $headers)) reply(500, 'No pudimos enviar tu mensaje. Escríbenos por WhatsApp.');
reply(200);
