package dev.golemmc.guard;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

class CooldownTest {
	private static final long SECOND = 1_000_000_000L;
	private final AtomicLong now = new AtomicLong(-5 * SECOND); // nanoTime pode ser negativo
	private final Cooldown cooldown = new Cooldown(10, now::get);

	@Test
	void liberaDepoisDoIntervaloESeparaJogadores() {
		UUID a = UUID.randomUUID();
		UUID b = UUID.randomUUID();
		assertEquals(0, cooldown.remainingSeconds(a));
		cooldown.markUsed(a);
		assertEquals(10, cooldown.remainingSeconds(a));
		assertEquals(0, cooldown.remainingSeconds(b));
		now.addAndGet(9 * SECOND + 1);
		assertEquals(1, cooldown.remainingSeconds(a));
		now.addAndGet(SECOND);
		assertEquals(0, cooldown.remainingSeconds(a));
	}
}
