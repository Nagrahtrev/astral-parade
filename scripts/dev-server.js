const os = require('os');
const path = require('path');
const { isIPv4 } = require('net');
const { spawn, execFileSync } = require('child_process');

// ============================================================
// 局域网
// ============================================================

function getLanIP() {
  const interfaces = os.networkInterfaces();

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family !== 'IPv4' || iface.internal) continue;

      const ip = iface.address;

      if (ip.startsWith('169.254.')) continue;
      if (ip === '127.0.0.1') continue;

      if (isPrivateLAN(ip)) {
        return ip;
      }
    }
  }

  return null;
}

function isPrivateLAN(ip) {
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('172.')) {
    const second = parseInt(ip.split('.')[1], 10);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

// ============================================================
// Tailscale
// ============================================================

function getTailscaleIP() {
  const candidates = [process.platform === 'win32' ? 'tailscale.exe' : 'tailscale'];
  if (process.platform === 'win32') {
    for (const directory of [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
      if (directory) candidates.push(path.join(directory, 'Tailscale', 'tailscale.exe'));
    }
  }

  const options = {
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  };

  for (const cli of new Set(candidates)) {
    let output;
    try {
      output = execFileSync(cli, ['status', '--json'], options);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw new Error(`Tailscale 状态查询失败，请检查服务和连接：${error.stderr?.trim() || error.message}`);
    }

    let status;
    try {
      status = JSON.parse(output);
    } catch {
      throw new Error('无法解析 Tailscale 连接状态，请检查 Tailscale CLI。');
    }
    if (status?.BackendState !== 'Running' || status.Self?.Online !== true) {
      throw new Error('Tailscale 未连接，请先登录并连接当前设备的 Tailnet。');
    }

    let ip;
    try {
      ip = execFileSync(cli, ['ip', '-4'], options).trim();
    } catch (error) {
      throw new Error(`Tailscale IPv4 获取失败：${error.stderr?.trim() || error.message}`);
    }
    const [first, second] = ip.split('.').map(Number);
    if (!isIPv4(ip) || first !== 100 || second < 64 || second > 127) {
      throw new Error('Tailscale CLI 未返回有效的本机 Tailscale IPv4 地址。');
    }
    return ip;
  }

  throw new Error('未找到 Tailscale CLI，请安装 Tailscale，或将 tailscale.exe 所在目录加入 PATH。');
}

// ============================================================
// 启动
// ============================================================

function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => arg !== '--start' && arg !== '--tailscale');
  if (unknown.length) throw new Error(`未知启动参数：${unknown.join(' ')}`);
  const tailscale = args.includes('--tailscale');

  const ip = tailscale ? getTailscaleIP() : getLanIP();
  if (!ip) {
    console.error('！！！无法获取有效的局域网 IP 地址！！！');
    console.error('！！！请检查网络连接是否正常！！！');
    process.exit(1);
  }

  const network = tailscale ? 'Tailscale' : '局域网';
  console.log(`检测到${network} IP: ${ip}`);
  console.log(`${network}访问地址: http://${ip}:1313`);
  console.log('');

  const hugoArgs = [
    'server', '-D',
    '--bind', '0.0.0.0',
    '--baseURL', `http://${ip}:1313`,
    '--disableFastRender',
    '--noHTTPCache'
  ];
  const hugo = spawn('hugo', hugoArgs, { stdio: 'inherit' });
  hugo.on('error', (error) => {
    console.error(`Hugo 启动失败：${error.message}`);
    process.exit(1);
  });
  hugo.on('close', (code) => {
    process.exit(code);
  });
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
