package dev.golemmc.guard;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class GuardConfigTest {
	@TempDir
	Path dir;

	private GuardConfig load(String json) throws IOException {
		return GuardConfig.load(Files.writeString(dir.resolve("c.json"), json));
	}

	@Test
	void criaArquivoVazioQueSeLeDeVolta() throws IOException {
		Path file = dir.resolve("config/golem-guard.json");
		assertTrue(GuardConfig.load(file).golems().isEmpty());
		assertTrue(Files.exists(file));
		assertEquals(GuardConfig.load(file), GuardConfig.load(file));
	}

	@Test
	void leGolemsEIntervalos() throws IOException {
		UUID id = UUID.randomUUID();
		assertEquals(new GuardConfig(Set.of(id), Set.of(), 5, 7),
				load("{\"golems\":[\"" + id + "\"],\"killCooldownSeconds\":5,\"tpCooldownSeconds\":7}"));
	}

	@Test
	void entrarSemContaVemDesligado() throws IOException {
		assertFalse(load("{\"golems\":[]}").joinLanWithoutAccount());
		assertTrue(load("{\"golems\":[],\"joinLanWithoutAccount\":true}").joinLanWithoutAccount());
	}

	@Test
	void leDonos() throws IOException {
		UUID golem = UUID.randomUUID();
		UUID dono = UUID.randomUUID();
		assertEquals(Set.of(dono), load("{\"golems\":[\"" + golem + "\"],\"owners\":[\"" + dono + "\"]}").owners());
	}

	@Test
	void oGolemNaoPodeSerDono() {
		String id = "\"" + UUID.randomUUID() + "\"";
		assertThrows(IllegalStateException.class, () -> load("{\"golems\":[" + id + "],\"owners\":[" + id + "]}"));
	}

	@ParameterizedTest
	@ValueSource(strings = {
			"", "nada", "[]", "{\"golems\":null}", "{\"golems\":[\"Golem\"]}", "{\"golems\":[\"1-1-1-1-1\"]}",
			"{\"golems\":[null]}", "{\"golems\":[],\"owners\":null}", "{\"golems\":[],\"owners\":[\"Ana\"]}",
			"{\"golems\":[],\"owners\":\"Ana\"}", "{\"golems\":[],\"tpCooldownSeconds\":-1}"})
	void recusaArquivoInvalido(String json) {
		assertThrows(IllegalStateException.class, () -> load(json));
	}
}
