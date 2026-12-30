package dev.golemmc.guard;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.LongSupplier;

/** Intervalo mínimo entre usos bem-sucedidos, por jogador. Usado só na thread do servidor. */
final class Cooldown {
	private final long nanos;
	private final LongSupplier clock;
	private final Map<UUID, Long> lastUse = new HashMap<>();

	Cooldown(long seconds, LongSupplier nanoClock) {
		this.nanos = seconds * 1_000_000_000L;
		this.clock = nanoClock;
	}

	/** Segundos que faltam, arredondados para cima; 0 quando liberado. */
	long remainingSeconds(UUID player) {
		Long last = lastUse.get(player);
		if (last == null) return 0;
		long left = nanos - (clock.getAsLong() - last);
		return left <= 0 ? 0 : (left + 999_999_999L) / 1_000_000_000L;
	}

	void markUsed(UUID player) {
		lastUse.put(player, clock.getAsLong());
	}
}
