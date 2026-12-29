package dev.golemmc.guard;

import java.text.Normalizer;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

/** Decide o que fazer com {@code /golem <pedido>}, já sabendo que quem pediu é um dono. Não depende do Minecraft. */
public final class RequestPolicy {
	/**
	 * Abre toda mensagem de pedido. O jogo não aceita {@code §} digitado, e o guard descarta qualquer
	 * outra mensagem do servidor ao Golem que tenha {@link #SEAL}: só ele consegue mandar esta marca.
	 */
	public static final char SEAL = '\uE6A1';
	static final String MARK = "§" + SEAL;
	static final int MAX_LENGTH = 256;

	// Controle, formatação invisível, uso privado (inclui a marca), quebras de linha e cores do jogo.
	private static final Pattern UNSAFE = Pattern.compile("[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}\\p{Zl}\\p{Zp}§\\s]+");
	// As mesmas formas que o programa entende como ordem de parar.
	private static final Pattern STOP = Pattern.compile(
		"(para|pare|parar|stop)( (para|pare|tudo|quieto|parado|imediatamente|com isso))*"
			+ "|(para|pare) o que ((voce|vc|tu) )?(esta|ta) fazendo|(fica|fique) parado");
	private static final Pattern ACCENTS = Pattern.compile("\\p{M}+");
	private static final Pattern PUNCTUATION = Pattern.compile("[\\s,.!?]+");

	private RequestPolicy() {}

	public sealed interface Decision {}

	/** {@code golem} é o nome exato, como está na lista de jogadores online. */
	public record Relay(String golem, String text) implements Decision {}

	public record Deny(String reason) implements Decision {}

	/**
	 * @param raw o que veio depois de {@code /golem}
	 * @param golems nomes dos Golems online
	 */
	public static Decision decide(String raw, Collection<String> golems) {
		String text = clean(raw);
		if (text.length() > MAX_LENGTH) return new Deny("o pedido é grande demais: use até " + MAX_LENGTH + " letras");
		String wanted = null;
		if (text.startsWith("@")) {
			String[] parts = text.substring(1).split(" ", 2);
			wanted = parts[0];
			text = parts.length == 2 ? parts[1] : "";
		}
		if (text.isEmpty()) return new Deny("escreva o pedido: /golem <pedido>");
		if (golems.isEmpty()) return new Deny("o Golem não está no servidor");
		if (wanted == null) {
			if (golems.size() == 1) return new Relay(golems.iterator().next(), text);
			List<String> names = golems.stream().sorted().toList();
			return new Deny("há mais de um Golem (" + String.join(", ", names) + "). Diga qual: /golem @" + names.getFirst() + " <pedido>");
		}
		for (String name : golems) {
			if (name.equalsIgnoreCase(wanted)) return new Relay(name, text);
		}
		return new Deny("não há um Golem chamado " + wanted + " no servidor");
	}

	/** Uma linha só, sem nada invisível. */
	static String clean(String raw) {
		return UNSAFE.matcher(raw).replaceAll(" ").strip();
	}

	static boolean isStop(String text) {
		String plain = ACCENTS.matcher(Normalizer.normalize(text, Normalizer.Form.NFD)).replaceAll("").toLowerCase(Locale.ROOT);
		return STOP.matcher(PUNCTUATION.matcher(plain).replaceAll(" ").strip()).matches();
	}

	/** A linha que o programa do Golem lê. */
	static String line(UUID owner, String name, String text) {
		return MARK + "[golem-guard] pedido " + owner + " " + name + ": " + text;
	}
}
