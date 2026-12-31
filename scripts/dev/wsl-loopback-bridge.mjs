import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

// WSL's localhost forwarding can disappear after a Windows or WSL network
// change. Stream each connection through wsl.exe without exposing ComfyUI to
// the LAN or changing the user's WSL configuration.
const ports = process.argv.slice(2).map(Number);
if (!ports.length || ports.some(port => !Number.isInteger(port) || port < 1 || port > 65535)) {
  console.error('Usage: node scripts/dev/wsl-loopback-bridge.mjs <port> [port ...]');
  process.exit(2);
}

const distro = process.env.H3_WSL_DISTRO || 'H3-Ubuntu-24.04';
const servers = ports.map(port => {
  const server = createServer(socket => {
    const child = spawn('wsl.exe', ['-d', distro, '-u', 'h3', '--', '/usr/bin/nc', '127.0.0.1', String(port)], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    socket.pipe(child.stdin);
    child.stdout.pipe(socket);
    child.stderr.on('data', chunk => console.error(`WSL ${port}: ${String(chunk).trim()}`));
    child.on('error', error => { console.error(`WSL ${port}: ${error.message}`); socket.destroy(); });
    child.on('exit', () => socket.destroy());
    socket.on('error', () => child.kill());
    socket.on('close', () => child.kill());
  });
  server.on('error', error => { console.error(`Bridge ${port}: ${error.message}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`WSL bridge listening on 127.0.0.1:${port}`));
  return server;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { servers.forEach(server => server.close()); });
}
