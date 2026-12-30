package dev.golemmc.guard;

import java.util.Collection;

/**
 * Decide o que fazer com um comando digitado pelo Golem. Não depende do Minecraft.
 *
 * <p>Lista de permissão: tudo que não casar exatamente com uma das formas abaixo é negado.
 * <ul>
 *   <li>{@code kill}, {@code kill @s} ou {@code kill <nome do próprio Golem>}</li>
 *   <li>{@code tp <jogador online>} ou {@code teleport <jogador online>}</li>
 * </ul>
 */
public final class CommandPolicy {
	private CommandPolicy() {}

	public sealed interface Decision {}

	public record KillSelf() implements Decision {}

	/** {@code player} é o nome exato, como está na lista de jogadores online. */
	public record TeleportTo(String player) implements Decision {}

	public record Deny(String reason) implements Decision {}

	/**
	 * @param command texto do comando, sem a barra inicial
	 * @param self nome do Golem
	 * @param online nomes dos jogadores online
	 */
	public static Decision decide(String command, String self, Collection<String> online) {
		// -1 mantém pedaços vazios: espaços a mais não casam com nenhuma forma permitida.
		String[] parts = command.split(" ", -1);
		return switch (parts[0]) {
			case "kill" -> kill(parts, self);
			case "tp", "teleport" -> teleport(parts, self, online);
			default -> new Deny("comando não permitido");
		};
	}

	private static Decision kill(String[] parts, String self) {
		if (parts.length == 1) return new KillSelf();
		if (parts.length == 2 && (parts[1].equals("@s") || parts[1].equalsIgnoreCase(self))) return new KillSelf();
		return new Deny("/kill só vale para o próprio Golem");
	}

	private static Decision teleport(String[] parts, String self, Collection<String> online) {
		if (parts.length != 2) return new Deny("use só /tp <jogador>");
		String wanted = parts[1];
		if (wanted.equalsIgnoreCase(self)) return new Deny("o destino precisa ser outro jogador");
		for (String name : online) {
			if (name.equalsIgnoreCase(wanted)) return new TeleportTo(name);
		}
		return new Deny("o destino precisa ser um jogador online");
	}
}
