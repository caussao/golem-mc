package dev.golemmc.guard;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketAddress;
import java.net.SocketException;
import java.util.List;

/**
 * Se o jogo do Golem pode tratar um endereço como mundo da rede local. É o que o jogo já faz quando a
 * pessoa clica em um mundo da lista "LAN": sem conta conferida, ele tenta assim mesmo, e quem decide se
 * deixa entrar é o dono do mundo. Um servidor que confere contas continua recusando.
 */
public final class LanLogin {
	private LanLogin() {}

	public static boolean isLocal(SocketAddress address) {
		return address instanceof InetSocketAddress inet && inet.getAddress() != null && isLocal(inet.getAddress(), myNetworks());
	}

	/** Faixas privadas, ou a mesma rede de uma placa deste computador (as VPNs de jogo usam outras faixas). */
	static boolean isLocal(InetAddress address, List<InterfaceAddress> networks) {
		return address.isLoopbackAddress() || address.isSiteLocalAddress() || address.isLinkLocalAddress()
				|| networks.stream().anyMatch(n -> sameNetwork(address.getAddress(), n.getAddress().getAddress(), n.getNetworkPrefixLength()));
	}

	static boolean sameNetwork(byte[] a, byte[] b, int prefix) {
		// Um prefixo curto demais valeria para quase a internet inteira.
		if (a.length != b.length || prefix < 8 || prefix > a.length * 8) return false;
		for (int i = 0; i < prefix; i++) {
			if (((a[i / 8] ^ b[i / 8]) >> (7 - i % 8) & 1) != 0) return false;
		}
		return true;
	}

	private static List<InterfaceAddress> myNetworks() {
		try {
			return NetworkInterface.networkInterfaces().flatMap(n -> n.getInterfaceAddresses().stream()).toList();
		} catch (SocketException e) {
			return List.of();
		}
	}
}
