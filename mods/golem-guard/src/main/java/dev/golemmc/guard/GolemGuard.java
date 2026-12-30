package dev.golemmc.guard;

import java.io.IOException;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import net.fabricmc.api.ModInitializer;
import net.fabricmc.fabric.api.networking.v1.ServerPlayConnectionEvents;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerPlayer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Limita o que o Golem pode fazer por comando. O Golem nunca recebe permissão: os dois comandos
 * liberados são executados aqui, direto, e todo o resto é recusado.
 */
public final class GolemGuard implements ModInitializer {
	private static final Logger LOGGER = LoggerFactory.getLogger("golem-guard");
	private static final String PREFIX = "[golem-guard] ";

	private static volatile State state;

	private record State(GuardConfig config, Cooldown kill, Cooldown tp) {}

	@Override
	public void onInitialize() {
		try {
			configure(GuardConfig.load(FabricLoader.getInstance().getConfigDir().resolve("golem-guard.json")));
		} catch (IOException e) {
			throw new IllegalStateException(PREFIX + "não foi possível ler a configuração", e);
		}
		ServerPlayConnectionEvents.JOIN.register((listener, sender, server) -> {
			ServerPlayer player = listener.getPlayer();
			if (isGolem(player.getUUID()) && server.getPlayerList().isOp(player.nameAndId())) {
				LOGGER.warn("{} está na lista de OP. O guard ignora esse OP; remova com /deop.", name(player));
			}
		});
	}

	/** Troca a configuração em uso. Zera os intervalos. */
	public static void configure(GuardConfig config) {
		state = new State(config,
				new Cooldown(config.killCooldownSeconds(), System::nanoTime),
				new Cooldown(config.tpCooldownSeconds(), System::nanoTime));
		if (config.golems().isEmpty()) {
			LOGGER.warn("Nenhum Golem configurado: o guard não está limitando ninguém.");
		} else {
			LOGGER.info("Limitando {} Golem(s).", config.golems().size());
		}
	}

	public static boolean isGolem(UUID id) {
		State s = state;
		return s != null && s.config().golems().contains(id);
	}

	/** Trata um comando do Golem. Chamado na thread do servidor, no lugar do processamento normal. */
	public static void handleCommand(ServerPlayer golem, String command) {
		List<String> online = golem.level().getServer().getPlayerList().getPlayers().stream().map(GolemGuard::name).toList();
		switch (CommandPolicy.decide(command, name(golem), online)) {
			case CommandPolicy.KillSelf ignored -> kill(golem);
			case CommandPolicy.TeleportTo to -> teleport(golem, to.player());
			case CommandPolicy.Deny deny -> deny(golem, command, deny.reason());
		}
	}

	private static void kill(ServerPlayer golem) {
		if (waiting(golem, "kill", state.kill())) return;
		if (!golem.isAlive()) {
			deny(golem, "kill", "o Golem já está morto");
			return;
		}
		golem.kill(golem.level());
		if (golem.isAlive()) {
			// O jogo protege quem acabou de entrar ou de trocar de dimensão.
			deny(golem, "kill", "o jogo recusou agora; tente de novo");
			return;
		}
		state.kill().markUsed(golem.getUUID());
		allow(golem, "kill");
	}

	private static void teleport(ServerPlayer golem, String targetName) {
		String command = "tp " + targetName;
		if (waiting(golem, command, state.tp())) return;
		ServerPlayer target = golem.level().getServer().getPlayerList().getPlayerByName(targetName);
		if (target == null || !target.isAlive() || target.isSpectator()) {
			deny(golem, command, "o jogador não pode ser destino agora");
			return;
		}
		if (!golem.isAlive() || !golem.teleportTo(target.level(), target.getX(), target.getY(), target.getZ(),
				Set.of(), target.getYRot(), target.getXRot(), true)) {
			deny(golem, command, "o teleporte falhou");
			return;
		}
		// Como no /tp do jogo: a queda anterior não continua no destino.
		golem.setDeltaMovement(golem.getDeltaMovement().multiply(1, 0, 1));
		golem.setOnGround(true);
		state.tp().markUsed(golem.getUUID());
		allow(golem, command);
	}

	private static boolean waiting(ServerPlayer golem, String command, Cooldown cooldown) {
		long left = cooldown.remainingSeconds(golem.getUUID());
		if (left == 0) return false;
		deny(golem, command, "aguarde " + left + " s");
		return true;
	}

	private static void allow(ServerPlayer golem, String command) {
		LOGGER.info("PERMITIDO {}: /{}", name(golem), command);
		golem.sendSystemMessage(Component.literal(PREFIX + "ok: /" + command));
	}

	private static void deny(ServerPlayer golem, String command, String reason) {
		// Sem quebras de linha: o texto vem do cliente e não pode forjar outra linha no log.
		LOGGER.warn("NEGADO {}: /{} ({})", name(golem), command.replaceAll("\\p{Cntrl}", "?"), reason);
		golem.sendSystemMessage(Component.literal(PREFIX + "negado: " + reason));
	}

	private static String name(ServerPlayer player) {
		return player.getGameProfile().name();
	}
}
