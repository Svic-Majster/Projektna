"""
Omrezni protokol nad TCP.
Okvir: [4 bajti: uint32 big-endian dolzina glave] [glava JSON] [binarni podatki ...]
Polje "velikosti" v glavi pove dolzine binarnih delov.
"""

import json
import socket
import struct

NAJVECJA_GLAVA = 1_000_000  # zascita pred povezavami, ki ne govorijo tega protokola


# poslje glavo in binarne podatke
def poslji(sock: socket.socket, glava: dict, podatki: list[bytes] = ()) -> None:
	glava["velikosti"] = [len(p) for p in podatki]
	glava_b: bytes     = json.dumps(glava).encode("utf-8")
	sock.sendall(struct.pack("!I", len(glava_b)) + glava_b)
	for p in podatki: sock.sendall(p)


# prebere natanko n bajtov (recv jih lahko vrne manj)
def beri_tocno(sock: socket.socket, n: int) -> bytes:
	buf = bytearray()
	while len(buf) < n:
		kos = sock.recv(min(n - len(buf), 65536))
		if not kos: raise ConnectionError("povezava zaprta")
		buf += kos
	return bytes(buf)


# prejme eno sporocilo, vrne (glava, podatki)
def prejmi(sock: socket.socket) -> tuple[dict, list[bytes]]:
	(dolzina,) = struct.unpack("!I", beri_tocno(sock, 4))
	if dolzina > NAJVECJA_GLAVA: raise ValueError("neveljavno sporocilo")
	glava   = json.loads(beri_tocno(sock, dolzina))
	podatki = [beri_tocno(sock, n) for n in glava["velikosti"]]
	return glava, podatki
