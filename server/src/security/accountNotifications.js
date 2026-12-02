/** Avisos privados SSE: solo se suscribe la sesión autenticada a su propia cuenta.
 * El monolito avisa al confirmar una desactivación, sin esperar al siguiente clic.
 * Cada pestaña se desuscribe al desconectarse. Un latido revalida la cuenta tras reconexiones
 * o cambios externos; no transmite correos, credenciales ni datos de otras cuentas.
 */
export function createAccountNotifications(users) {
  const connections = new Map();
  const key = id => String(id).toLowerCase();

  function deactivate(userId) {
    for (const connection of [...(connections.get(key(userId)) ?? [])]) {
      connection.send('account-deactivated');
    }
  }

  function watch(req, res) {
    const userId = req.user.id;
    const id = key(userId);
    res.status(200).set({
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write('retry: 3000\n: connected\n\n');
    let closed = false;
    let checking = false;
    let timer;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      const current = connections.get(id);
      current?.delete(connection);
      if (current?.size === 0) connections.delete(id);
    };
    const connection = {
      send(event) {
        if (closed) return;
        res.write(`event: ${event}\ndata: {}\n\n`);
        cleanup();
        res.end();
      },
    };
    if (!connections.has(id)) connections.set(id, new Set());
    connections.get(id).add(connection);
    res.on('close', cleanup);

    async function check() {
      if (closed || checking) return;
      checking = true;
      try {
        const account = await users.findById(userId);
        if (closed) return;
        if (account && !account.activo) connection.send('account-deactivated');
        else if (!account) connection.send('session-ended');
        else res.write(': heartbeat\n\n');
      } catch {
        // Ante un fallo temporal no afirmar que se desactivó una cuenta.
        cleanup();
        res.end();
      } finally { checking = false; }
    }
    timer = setInterval(check, 15000);
    timer.unref?.();
    // Cubre una desactivación ocurrida entre requireAuth y la suscripción.
    void check();
  }

  return { watch, deactivate };
}
