import { describe, expect, it } from 'vitest';
import { isHomeAddress, tvEndpoint } from './home-network.js';

const card = (address: string, bits: number) => ({
  address,
  cidr: `${address}/${bits}`,
  family: 'IPv4' as const,
  netmask: '',
  mac: '',
  internal: false,
});
const none = {};

// Nothing here connects: the functions only say yes or no
describe('the addresses a TV may have', () => {
  it('are those of private networks', () => {
    for (const address of ['10.0.0.7', '172.16.0.1', '172.31.255.254', '192.168.1.20']) {
      expect(isHomeAddress(address, none, false), address).toBe(true);
    }
  });

  it.each([
    ['public', ['8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '192.169.0.1', '11.0.0.1', '100.64.0.1']],
    ['loopback', ['127.0.0.1', '127.1.2.3', '0.0.0.0', '::1']],
    ['link-local', ['169.254.169.254', '169.254.1.1', 'fe80::1']],
    ['multicast or broadcast', ['224.0.0.1', '239.255.255.250', '255.255.255.255']],
    ['IPv6, mapped or not', ['::ffff:192.168.1.20', '::ffff:c0a8:114', '[::ffff:192.168.1.20]', 'fd00::1', '64:ff9b::c0a8:114']],
    ['names', ['localhost', 'tv.local', 'lgwebostv', '192.168.1.20.example.com', 'example.com', '']],
    ['written another way', ['3232235796', '0xc0a80114', '192.168.276', '0300.0250.1.20', '192.168.001.020', '192.168.1.20:22', '192.168.1.20/24', ' 192.168.1.20', '192.168.1.20\n', 'http://192.168.1.20', '192.168.1.20@8.8.8.8']],
  ])('are none that are %s', (_, addresses) => {
    for (const address of addresses) expect(isHomeAddress(address, none, false), address).toBe(false);
  });

  it('are not the server’s own', () => {
    const own = { lo: [card('127.0.0.1', 8)], en0: [card('192.168.1.5', 24)] };
    expect(isHomeAddress('192.168.1.5', own, false)).toBe(false);
    // On no container network, the TV stands in the same network as the server
    expect(isHomeAddress('192.168.1.20', own, false)).toBe(true);
  });

  it('are none on a container’s networks, where the database, other containers and the machine are', () => {
    const own = { eth0: [card('172.20.0.3', 16)], eth1: [card('192.168.32.4', 20)] };
    for (const address of ['172.20.0.3', '172.20.0.1', '172.20.200.9', '192.168.32.1', '192.168.47.2']) {
      expect(isHomeAddress(address, own, true), address).toBe(false);
    }
    expect(isHomeAddress('192.168.1.20', own, true)).toBe(true);
  });

  it('are called on three ports alone, and are checked right before', () => {
    const at = (service: 'secure' | 'plain' | 'wake') => tvEndpoint('10.255.254.253', service).port;
    expect([at('secure'), at('plain'), at('wake')]).toEqual([3001, 3000, 9]);
    // The app as it ships refuses where the tests' stand-in for a TV listens
    for (const address of ['127.0.0.1', '8.8.8.8', 'localhost']) expect(() => tvEndpoint(address, 'secure')).toThrow('Not an address');
  });
});
