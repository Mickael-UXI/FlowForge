import { lookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const v4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  v4.addSubnet(network, prefix, 'ipv4');
}

const v6 = new BlockList();
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  // IPv4 mapped and translated forms could smuggle a private IPv4 address.
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  v6.addSubnet(network, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !v4.check(address, 'ipv4');
  if (family === 6) return !v6.check(address, 'ipv6');
  return false;
}

const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home.arpa'];

export type BaseCheck = { ok: true; url: URL } | { ok: false; reason: string };

export function checkBaseUrl(base: string, allowlist: readonly string[] = []): BaseCheck {
  const fail = (reason: string): BaseCheck => ({ ok: false, reason });
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return fail('Informe um endereço válido, começando por https://');
  }
  if (url.protocol !== 'https:') return fail('A conexão precisa usar HTTPS.');
  if (url.username || url.password) return fail('Não coloque usuário ou senha no endereço; use a autenticação da conexão.');
  if (url.search || url.hash) return fail('O endereço base não pode ter "?" nem "#".');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host)) {
    if (!isPublicAddress(host)) return fail('Endereços internos ou reservados não são permitidos.');
  } else if (!host.includes('.') || host === 'localhost' || INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return fail('Nomes de rede interna não são permitidos.');
  }
  if (allowlist.length && !allowlist.includes(host)) return fail('Este destino não está na lista de destinos aprovados.');
  return { ok: true, url };
}

export function buildTargetUrl(base: string, path: string, query: Record<string, string>): URL {
  const origin = new URL(base);
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    throw new Error('O caminho tem uma codificação inválida.');
  }
  const unsafe =
    !path.startsWith('/') ||
    path.startsWith('//') ||
    /[\\?#\s]/.test(decoded) ||
    decoded.includes('://') ||
    decoded.split('/').some((segment) => segment === '..' || segment === '.');
  if (unsafe) throw new Error('Caminho não permitido: use um caminho relativo simples, como /pedidos.');
  const basePath = origin.pathname.replace(/\/+$/, '');
  const url = new URL(basePath + path, origin.origin);
  if (url.origin !== origin.origin || !url.pathname.startsWith(`${basePath}/`)) {
    throw new Error('O caminho sai do destino aprovado.');
  }
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url;
}

/** DNS lookup that only hands public addresses to the socket (prevents rebinding). */
export const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true, family: options.family ?? 0 }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    if (!addresses.length || addresses.some((item) => !isPublicAddress(item.address))) {
      return callback(Object.assign(new Error(`O destino ${hostname} resolve para um endereço interno.`), { code: 'EBLOCKED' }), '', 0);
    }
    if (options.all) return (callback as (e: null, list: typeof addresses) => void)(null, addresses);
    return callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};
