"""Which hosts a captured page may reach: public ones only."""
from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse


def is_public_ip(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    mapped = getattr(ip, "ipv4_mapped", None)
    if mapped is not None:
        ip = mapped
    # `is_global` also rules out shared address space (100.64.0.0/10), which
    # carrier NAT and Tailscale use.
    return ip.is_global and not (ip.is_multicast or ip.is_reserved)


def is_private_host(host: str) -> bool:
    """True when any address is not public, or the name cannot be resolved."""
    try:
        addresses = [info[4][0] for info in socket.getaddrinfo(host, None)]
        return not addresses or not all(is_public_ip(address) for address in addresses)
    except Exception:
        return True


def check_public(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("invalid scheme")
    host = parsed.hostname
    if not host:
        raise ValueError("missing host")
    if is_private_host(host):
        raise ValueError("ssrf: private host")
    return host
