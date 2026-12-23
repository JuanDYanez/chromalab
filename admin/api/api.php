<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
start_chroma_session();

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = trim((string)($_GET['action'] ?? ''));

try {
    $pdo = get_pdo();

    // ---------- 1. ESTADO DE SESIÓN ----------
    if ($action === 'session' && $method === 'GET') {
        $authenticated = !empty($_SESSION['user']['id']);
        json_response([
            'ok' => true,
            'authenticated' => $authenticated,
            'user' => $authenticated ? $_SESSION['user'] : null,
            'csrfToken' => $_SESSION['csrf_token'],
        ]);
    }

    // ---------- 2. LOGIN ----------
    if ($action === 'login' && $method === 'POST') {
        $body = read_json_body();
        $username = trim((string)($body['username'] ?? ''));
        $password = (string)($body['password'] ?? '');

        if ($username === '' || $password === '') {
            json_response(['ok' => false, 'error' => 'Ingresa usuario y contraseña.'], 422);
        }

        $stmt = $pdo->prepare('SELECT id, username, password_hash, full_name FROM chroma_users WHERE username = ? LIMIT 1');
        $stmt->execute([$username]);
        $user = $stmt->fetch();

        if (!$user || !password_verify($password, $user['password_hash'])) {
            json_response(['ok' => false, 'error' => 'Usuario o contraseña incorrectos.'], 401);
        }

        session_regenerate_id(true);
        $_SESSION['user'] = [
            'id' => (int)$user['id'],
            'username' => $user['username'],
            'fullName' => $user['full_name'],
        ];
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));

        json_response([
            'ok' => true,
            'user' => $_SESSION['user'],
            'csrfToken' => $_SESSION['csrf_token'],
        ]);
    }

    // ---------- 3. LOGOUT ----------
    if ($action === 'logout' && $method === 'POST') {
        require_csrf();
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(session_name(), '', time() - 42000, $params['path'], $params['domain'] ?? '', $params['secure'], $params['httponly']);
        }
        session_destroy();
        json_response(['ok' => true]);
    }

    // ---------- A PARTIR DE AQUÍ TODO REQUIERE SESIÓN ----------
    require_auth();

    // ---------- 4. OBTENER CONFIGURACIÓN DEL EMISOR ----------
    if ($action === 'config' && $method === 'GET') {
        $row = $pdo->query('SELECT issuer_name, issuer_id, issuer_phone, pay_method, pay_account, pay_holder FROM chroma_settings WHERE id = 1')->fetch();
        json_response([
            'ok' => true,
            'config' => $row ? [
                'issuerName' => $row['issuer_name'],
                'issuerId' => $row['issuer_id'],
                'issuerPhone' => $row['issuer_phone'],
                'payMethod' => $row['pay_method'],
                'payAccount' => $row['pay_account'],
                'payHolder' => $row['pay_holder'],
            ] : null,
        ]);
    }

    // ---------- 5. GUARDAR CONFIGURACIÓN DEL EMISOR ----------
    if ($action === 'config' && $method === 'POST') {
        require_csrf();
        $body = read_json_body();
        $stmt = $pdo->prepare(
            'INSERT INTO chroma_settings (id, issuer_name, issuer_id, issuer_phone, pay_method, pay_account, pay_holder)
             VALUES (1, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               issuer_name = VALUES(issuer_name),
               issuer_id = VALUES(issuer_id),
               issuer_phone = VALUES(issuer_phone),
               pay_method = VALUES(pay_method),
               pay_account = VALUES(pay_account),
               pay_holder = VALUES(pay_holder)'
        );
        $stmt->execute([
            trim((string)($body['issuerName'] ?? '')),
            trim((string)($body['issuerId'] ?? '')),
            trim((string)($body['issuerPhone'] ?? '')),
            trim((string)($body['payMethod'] ?? '')),
            trim((string)($body['payAccount'] ?? '')),
            trim((string)($body['payHolder'] ?? '')),
        ]);
        json_response(['ok' => true]);
    }

    // ---------- 6. LISTAR TODAS LAS CUENTAS ----------
    if ($action === 'invoices' && $method === 'GET') {
        $invRows = $pdo->query('SELECT * FROM chroma_invoices ORDER BY doc_date DESC, order_number DESC, updated_at DESC')->fetchAll();
        $itemRows = $pdo->query('SELECT * FROM chroma_invoice_items ORDER BY invoice_id ASC, sort_order ASC, id ASC')->fetchAll();

        $itemsByInv = [];
        foreach ($itemRows as $it) {
            $itemsByInv[$it['invoice_id']][] = [
                'name' => $it['service_name'],
                'unitPrice' => (float)$it['unit_price'],
                'qty' => (float)$it['qty'],
            ];
        }

        $list = array_map(static function (array $r) use ($itemsByInv): array {
            return [
                'id' => $r['id'],
                'status' => $r['status'] === 'draft' ? 'draft' : 'final',
                'orderNumber' => $r['order_number'],
                'date' => $r['doc_date'],
                'clientName' => $r['client_name'],
                'clientId' => $r['client_id'],
                'services' => $itemsByInv[$r['id']] ?? [],
                'issuer' => [
                    'issuerName' => $r['issuer_name'],
                    'issuerId' => $r['issuer_id'],
                    'issuerPhone' => $r['issuer_phone'],
                    'payMethod' => $r['pay_method'],
                    'payAccount' => $r['pay_account'],
                    'payHolder' => $r['pay_holder'],
                ],
                'updatedAt' => $r['updated_at'],
            ];
        }, $invRows);

        json_response(['ok' => true, 'invoices' => $list]);
    }

    // ---------- 7. GUARDAR / ACTUALIZAR CUENTA (BORRADOR O DEFINITIVA) ----------
    if ($action === 'save_invoice' && $method === 'POST') {
        require_csrf();
        $body = read_json_body();

        $id = trim((string)($body['id'] ?? ''));
        $status = (($body['status'] ?? 'draft') === 'final') ? 'final' : 'draft';
        $orderNumber = trim((string)($body['orderNumber'] ?? ''));
        $docDate = trim((string)($body['date'] ?? date('Y-m-d')));
        $clientName = trim((string)($body['clientName'] ?? ''));
        $clientId = trim((string)($body['clientId'] ?? ''));
        $services = is_array($body['services'] ?? null) ? $body['services'] : [];
        $issuer = is_array($body['issuer'] ?? null) ? $body['issuer'] : [];

        if ($id === '' || !preg_match('/^\d{6}-\d{3}$/', $orderNumber)) {
            json_response(['ok' => false, 'error' => 'ID o número de orden inválido (formato AAAAMM-###).'], 422);
        }

        // Proteger cuenta definitiva contra degradación a borrador
        $chk = $pdo->prepare('SELECT status FROM chroma_invoices WHERE id = ? LIMIT 1');
        $chk->execute([$id]);
        $existing = $chk->fetch();
        if ($existing && $existing['status'] === 'final' && $status === 'draft') {
            json_response(['ok' => false, 'error' => 'Una cuenta definitiva no puede degradarse a borrador.'], 409);
        }

        // Recalcular total en el servidor
        $grandTotal = 0;
        $cleanItems = [];
        foreach ($services as $idx => $s) {
            $name = trim((string)($s['name'] ?? ''));
            $unit = max(0, (int)round((float)($s['unitPrice'] ?? 0)));
            $qty = max(0.0, (float)($s['qty'] ?? 0));
            $lineTotal = (int)round($unit * $qty);
            $grandTotal += $lineTotal;
            $cleanItems[] = [$idx, $name, $unit, $qty, $lineTotal];
        }

        $pdo->beginTransaction();

        $stmt = $pdo->prepare(
            'INSERT INTO chroma_invoices
               (id, status, order_number, doc_date, client_name, client_id,
                issuer_name, issuer_id, issuer_phone, pay_method, pay_account, pay_holder, grand_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               status = VALUES(status),
               order_number = VALUES(order_number),
               doc_date = VALUES(doc_date),
               client_name = VALUES(client_name),
               client_id = VALUES(client_id),
               issuer_name = VALUES(issuer_name),
               issuer_id = VALUES(issuer_id),
               issuer_phone = VALUES(issuer_phone),
               pay_method = VALUES(pay_method),
               pay_account = VALUES(pay_account),
               pay_holder = VALUES(pay_holder),
               grand_total = VALUES(grand_total)'
        );

        $stmt->execute([
            $id,
            $status,
            $orderNumber,
            $docDate,
            $clientName,
            $clientId,
            trim((string)($issuer['issuerName'] ?? 'Karol Hernández')),
            trim((string)($issuer['issuerId'] ?? 'CC 1030554500')),
            trim((string)($issuer['issuerPhone'] ?? '3233054665')),
            trim((string)($issuer['payMethod'] ?? 'Nequi')),
            trim((string)($issuer['payAccount'] ?? '3233054665')),
            trim((string)($issuer['payHolder'] ?? 'Karol Hernández')),
            $grandTotal,
        ]);

        $delItems = $pdo->prepare('DELETE FROM chroma_invoice_items WHERE invoice_id = ?');
        $delItems->execute([$id]);

        $insItem = $pdo->prepare(
            'INSERT INTO chroma_invoice_items (invoice_id, sort_order, service_name, unit_price, qty, line_total)
             VALUES (?, ?, ?, ?, ?, ?)'
        );
        foreach ($cleanItems as $ci) {
            $insItem->execute([$id, $ci[0], $ci[1], $ci[2], $ci[3], $ci[4]]);
        }

        $pdo->commit();
        json_response(['ok' => true, 'id' => $id, 'grandTotal' => $grandTotal]);
    }

    // ---------- 8. ELIMINAR CUENTA ----------
    if ($action === 'delete_invoice' && $method === 'POST') {
        require_csrf();
        $body = read_json_body();
        $id = trim((string)($body['id'] ?? ''));
        if ($id === '') {
            json_response(['ok' => false, 'error' => 'ID requerido.'], 422);
        }

        $stmt = $pdo->prepare('DELETE FROM chroma_invoices WHERE id = ?');
        $stmt->execute([$id]);
        json_response(['ok' => true]);
    }

    json_response(['ok' => false, 'error' => 'Acción no encontrada.'], 404);
} catch (PDOException $e) {
    if (isset($pdo) && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    if ((string)$e->getCode() === '23000') {
        json_response(['ok' => false, 'error' => 'El número de orden ya existe en la base de datos.'], 409);
    }
    error_log('Chroma DB Error: ' . $e->getMessage());
    json_response(['ok' => false, 'error' => 'Error interno de base de datos.'], 500);
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    error_log('Chroma API Error: ' . $e->getMessage());
    json_response(['ok' => false, 'error' => 'Error inesperado en el servidor.'], 500);
}