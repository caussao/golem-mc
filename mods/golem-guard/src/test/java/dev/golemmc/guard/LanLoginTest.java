package dev.golemmc.guard;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.UnknownHostException;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class LanLoginTest {
	@ParameterizedTest
	@CsvSource({
			"127.0.0.1,true", "192.168.0.7,true", "10.1.2.3,true", "172.16.0.1,true", "172.31.255.1,true", "169.254.1.1,true", "::1,true",
			"172.32.0.1,false", "8.8.8.8,false", "26.10.20.30,false", "192.169.0.1,false"})
	void soARedeLocal(String ip, boolean local) throws UnknownHostException {
		assertEquals(local, LanLogin.isLocal(InetAddress.getByName(ip), List.of()));
	}

	@ParameterizedTest
	@CsvSource({
			"26.10.20.30,26.1.2.3,8,true", "27.10.20.30,26.1.2.3,8,false", "200.1.2.3,200.1.2.200,24,true", "200.1.3.3,200.1.2.200,24,false",
			"200.1.2.130,200.1.2.200,25,true", "200.1.2.3,200.1.2.200,25,false", "8.8.8.8,26.1.2.3,0,false", "8.8.8.8,::1,8,false"})
	void aMesmaRedeDeUmaPlaca(String ip, String minha, int prefixo, boolean mesma) throws UnknownHostException {
		assertEquals(mesma, LanLogin.sameNetwork(InetAddress.getByName(ip).getAddress(), InetAddress.getByName(minha).getAddress(), prefixo));
	}

	@Test
	void umNomeSemIpNaoVale() {
		assertFalse(LanLogin.isLocal(InetSocketAddress.createUnresolved("mundo.exemplo", 25565)));
		assertTrue(LanLogin.isLocal(new InetSocketAddress(InetAddress.getLoopbackAddress(), 25565)));
	}
}
