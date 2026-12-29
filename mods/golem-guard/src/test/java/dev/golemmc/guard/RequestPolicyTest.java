package dev.golemmc.guard;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class RequestPolicyTest {
	private static final List<String> ONE = List.of("Golem");
	private static final List<String> TWO = List.of("Golem", "Barro");

	private static String reason(String raw, List<String> golems) {
		return assertInstanceOf(RequestPolicy.Deny.class, RequestPolicy.decide(raw, golems)).reason();
	}

	@Test
	void semNomeVaiParaOUnicoGolem() {
		assertEquals(new RequestPolicy.Relay("Golem", "faz uma casa"), RequestPolicy.decide(" faz uma casa ", ONE));
	}

	@Test
	void comNomeEscolheOGolem() {
		assertEquals(new RequestPolicy.Relay("Barro", "vem cá"), RequestPolicy.decide("@barro vem cá", TWO));
		assertEquals(new RequestPolicy.Relay("Golem", "vem"), RequestPolicy.decide("@Golem vem", ONE));
	}

	@Test
	void explicaQuandoNaoDaParaEntregar() {
		assertTrue(reason("vem", TWO).contains("/golem @Barro <pedido>"));
		assertTrue(reason("@Outro vem", TWO).contains("Outro"));
		assertEquals("o Golem não está no servidor", reason("vem", List.of()));
		for (String vazio : List.of("", "   ", "@Golem", "@Golem  ", "@", "\u200b")) {
			assertTrue(reason(vazio, ONE).startsWith("escreva o pedido"), vazio);
		}
	}

	@Test
	void limitaOTamanho() {
		assertInstanceOf(RequestPolicy.Relay.class, RequestPolicy.decide("a".repeat(256), ONE));
		assertTrue(reason("a".repeat(257), ONE).contains("256"));
		assertTrue(reason("@" + "a".repeat(300) + " vem", ONE).contains("256"));
	}

	@Test
	void oTextoFicaEmUmaLinhaSemNadaInvisivel() {
		assertEquals("a b c d e f g h", RequestPolicy.clean("a\nb\r\nc\u2028d\u0085e\tf\u202Eg\0h"));
		assertEquals("c oi", RequestPolicy.clean("§c oi" + RequestPolicy.MARK));
		assertEquals("ação 🏠", RequestPolicy.clean("ação 🏠"));
	}

	@Test
	void aLinhaLevaMarcaUuidNomeETexto() {
		UUID id = UUID.fromString("00000000-0000-0000-0000-000000000001");
		// O mesmo texto está em packages/corpo/test/chamado.test.ts.
		assertEquals("\u00A7\uE6A1[golem-guard] pedido 00000000-0000-0000-0000-000000000001 Ana: faz uma casa",
				RequestPolicy.line(id, "Ana", "faz uma casa"));
	}

	@ParameterizedTest
	@ValueSource(strings = {"para", "pare", "PARA", "Pare!", "pára", "para...", "parar", "stop", "para, para!", "Para tudo!", "fica parado", "para o que você está fazendo"})
	void pararNaoEspera(String text) {
		assertTrue(RequestPolicy.isStop(text));
	}

	@ParameterizedTest
	@ValueSource(strings = {"para casa", "parede", "não para", "continua", "para, vem", "para o que fazer", "fica aqui"})
	void oRestoEspera(String text) {
		assertFalse(RequestPolicy.isStop(text));
	}
}
