import { existsSync } from 'node:fs';
import { BlockList, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

// RFC 1918. An address of IPv6 is not taken, and so none that wraps one of IPv4
const home = new BlockList();
home.addSubnet('10.0.0.0', 8);
home.addSubnet('172.16.0.0', 12);
home.addSubnet('192.168.0.0', 16);

const inContainer = () => existsSync('/.dockerenv') || existsSync('/run/.containerenv');

/**
 * Whether the server may call an address for a TV (SPEC §8.3): one of a private network, written as numbers, that is
 * not the server's own. In a container, whose networks hold other containers and the machine itself, nothing on them.
 */
export function isHomeAddress(address: string, own = networkInterfaces(), container = inContainer()): boolean {
  if (!isIPv4(address) || !home.check(address)) return false;
  const refused = new BlockList();
  for (const { family, address: mine, cidr } of Object.values(own).flatMap((addresses) => addresses ?? [])) {
    if (family !== 'IPv4') continue;
    refused.addAddress(mine);
    if (container && cidr) refused.addSubnet(mine, Number(cidr.split('/')[1]));
  }
  return !refused.check(address);
}

/** Where a TV listens: asked right before each connection, so that a stored address is checked again. */
export function tvEndpoint(address: string, service: 'secure' | 'plain' | 'wake') {
  if (!isHomeAddress(address)) throw new Error('Not an address of the home network');
  return { host: address, port: { secure: 3001, plain: 3000, wake: 9 }[service] };
}
