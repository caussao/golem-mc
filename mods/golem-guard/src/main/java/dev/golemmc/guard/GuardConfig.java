package dev.golemmc.guard;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonParseException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/** Conteúdo de {@code config/golem-guard.json}. */
public record GuardConfig(Set<UUID> golems, long killCooldownSeconds, long tpCooldownSeconds) {
	private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
	private static final long DEFAULT_KILL = 30;
	private static final long DEFAULT_TP = 10;

	public GuardConfig {
		golems = Set.copyOf(golems);
		if (killCooldownSeconds < 0 || tpCooldownSeconds < 0) {
			throw new IllegalArgumentException("os intervalos não podem ser negativos");
		}
	}

	private static final class Raw {
		List<String> golems = List.of();
		long killCooldownSeconds = DEFAULT_KILL;
		long tpCooldownSeconds = DEFAULT_TP;
	}

	/**
	 * Lê o arquivo, ou cria um vazio se não existir. Um arquivo inválido lança exceção de propósito:
	 * é melhor o servidor não abrir do que abrir com o Golem sem limites.
	 */
	public static GuardConfig load(Path file) throws IOException {
		if (Files.notExists(file)) {
			Files.createDirectories(file.getParent());
			Files.writeString(file, GSON.toJson(new Raw()) + "\n");
		}
		try {
			Raw raw = GSON.fromJson(Files.readString(file), Raw.class);
			if (raw == null || raw.golems == null) throw new IllegalArgumentException("falta a lista \"golems\"");
			Set<UUID> ids = raw.golems.stream().map(GuardConfig::uuid).collect(Collectors.toSet());
			return new GuardConfig(ids, raw.killCooldownSeconds, raw.tpCooldownSeconds);
		} catch (JsonParseException | IllegalArgumentException e) {
			throw new IllegalStateException("[golem-guard] configuração inválida em " + file + ": " + e.getMessage(), e);
		}
	}

	private static UUID uuid(String text) {
		// UUID.fromString aceita formas encurtadas; aqui só vale a forma completa.
		if (text == null || text.length() != 36) throw new IllegalArgumentException("UUID inválido: " + text);
		return UUID.fromString(text);
	}
}
