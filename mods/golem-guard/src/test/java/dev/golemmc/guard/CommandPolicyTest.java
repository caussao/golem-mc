package dev.golemmc.guard;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class CommandPolicyTest {
	private static final List<String> ONLINE = List.of("Golem", "Ana", "Beto_99");

	private static CommandPolicy.Decision decide(String command) {
		return CommandPolicy.decide(command, "Golem", ONLINE);
	}

	@ParameterizedTest
	@ValueSource(strings = {"kill", "kill @s", "kill Golem", "kill golem"})
	void permiteMatarASiMesmo(String command) {
		assertInstanceOf(CommandPolicy.KillSelf.class, decide(command));
	}

	@Test
	void permiteIrAteJogadorOnline() {
		assertEquals(new CommandPolicy.TeleportTo("Ana"), decide("tp Ana"));
		assertEquals(new CommandPolicy.TeleportTo("Ana"), decide("teleport ana"));
		assertEquals(new CommandPolicy.TeleportTo("Beto_99"), decide("tp Beto_99"));
	}

	@ParameterizedTest
	@ValueSource(strings = {
			"kill Ana", "kill @a", "kill @e", "kill @p", "kill @r", "kill @n", "kill @s[type=player]",
			"kill @e[name=Golem]", "kill Golem Ana", "kill  @s", "kill ", "KILL", "Kill",
			"kill 00000000-0000-0000-0000-000000000000"})
	void negaKillEmOutroAlvo(String command) {
		assertInstanceOf(CommandPolicy.Deny.class, decide(command));
	}

	@ParameterizedTest
	@ValueSource(strings = {
			"tp", "tp ", "tp 0 64 0", "tp ~ ~10 ~", "tp ^ ^ ^5", "tp @a", "tp @p", "tp @s", "tp @r[limit=1]",
			"tp Golem", "tp Golem Ana", "tp Ana Golem", "tp Ana Beto_99", "tp @a Golem", "tp Ana 0 64 0",
			"tp Ninguem", "tp  Ana", "tp Ana ", " tp Ana", "tp\tAna", "tp Ana\n", "TP Ana",
			"teleport 0 64 0", "teleport Ana Golem"})
	void negaTeleporteForaDaRegra(String command) {
		assertInstanceOf(CommandPolicy.Deny.class, decide(command));
	}

	@ParameterizedTest
	@ValueSource(strings = {
			"", " ", "/kill", "//tp Ana", "minecraft:kill", "minecraft:kill @s", "minecraft:tp Ana",
			"execute as Ana run kill", "execute at Ana run tp @s ~ ~ ~", "execute run kill", "return run kill",
			"function x:y", "schedule function x:y 1t", "gamemode creative", "give @s diamond", "op Golem",
			"damage Ana 1000", "summon tnt", "setblock 0 0 0 stone", "effect give @s speed", "spreadplayers 0 0 1 5 false @s",
			"ride @s mount Ana", "gamerule keep_inventory false", "say oi", "msg Ana oi", "help", "killall", "tpa Ana",
			"golem vem", "golem @Golem vem", "golem"})
	void negaTodoOResto(String command) {
		assertInstanceOf(CommandPolicy.Deny.class, decide(command));
	}

	@Test
	void jogadorComNomeDeSeletorNaoViraSeletor() {
		// Só casa por nome exato na lista; nunca é interpretado como seletor.
		assertEquals(new CommandPolicy.TeleportTo("@a"), CommandPolicy.decide("tp @a", "Golem", List.of("Golem", "@a")));
	}
}
