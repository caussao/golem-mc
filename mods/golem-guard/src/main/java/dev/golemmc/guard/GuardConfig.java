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

/**
 * Conteúdo de {@code config/golem-guard.json}.
 *
 * @param joinLanWithoutAccount só para o jogo do próprio Golem: ele entra sem conta em mundos da rede local.
 *     No jogo de quem abre o mundo não muda nada.
 */
public record GuardConfig(Set<UUID> golems, Set<UUID> owners, long killCooldownSeconds, long tpCooldownSeconds, boolean joinLanWithoutAccount) {
	private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
	private static final long DEFAULT_KILL = 30;
	private static final long DEFAULT_TP = 10;

	public GuardConfig {
		golems = Set.copyOf(golems);
		owners = Set.copyOf(owners);
		if (owners.stream().anyMatch(golems::contains)) {
			throw new IllegalArgumentException("o mesmo UUID está em \"golems\" e em \"owners\"");
		}
		if (killCooldownSeconds < 0 || tpCooldownSeconds < 0) {
			throw new IllegalArgumentException("os intervalos não podem ser negativos");
		}
	}

	public GuardConfig(Set<UUID> golems, Set<UUID> owners, long killCooldownSeconds, long tpCooldownSeconds) {
		this(golems, owners, killCooldownSeconds, tpCooldownSeconds, false);
	}

	private static final class Raw {
		List<String> golems = List.of();
		/** Quem pode usar {@code /golem}. */
		List<String> owners = List.of();
		long killCooldownSeconds = DEFAULT_KILL;
		long tpCooldownSeconds = DEFAULT_TP;
		boolean joinLanWithoutAccount;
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
			if (raw.owners == null) throw new IllegalArgumentException("\"owners\" precisa ser uma lista; use [] se não houver donos");
			return new GuardConfig(uuids(raw.golems), uuids(raw.owners), raw.killCooldownSeconds, raw.tpCooldownSeconds, raw.joinLanWithoutAccount);
		} catch (JsonParseException | IllegalArgumentException e) {
			throw new IllegalStateException("[golem-guard] configuração inválida em " + file + ": " + e.getMessage(), e);
		}
	}

	private static Set<UUID> uuids(List<String> texts) {
		return texts.stream().map(GuardConfig::uuid).collect(Collectors.toSet());
	}

	private static UUID uuid(String text) {
		// UUID.fromString aceita formas encurtadas; aqui só vale a forma completa.
		if (text == null || text.length() != 36) throw new IllegalArgumentException("UUID inválido: " + text);
		return UUID.fromString(text);
	}
}
