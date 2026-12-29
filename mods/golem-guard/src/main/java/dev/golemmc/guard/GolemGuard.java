package dev.golemmc.guard;

import com.mojang.serialization.JsonOps;
import java.io.IOException;
import java.net.SocketAddress;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import net.fabricmc.api.ModInitializer;
import net.fabricmc.fabric.api.command.v2.CommandRegistrationCallback;
import net.fabricmc.fabric.api.networking.v1.ServerPlayConnectionEvents;
import net.fabricmc.fabric.api.permission.v1.PermissionPredicates;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.commands.Commands;
import net.minecraft.commands.arguments.StringArgument;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.ComponentSerialization;
import net.minecraft.network.chat.contents.TranslatableContents;
import net.minecraft.network.protocol.game.ClientboundSystemChatPacket;
import net.minecraft.server.level.ServerPlayer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Limita o que o Golem pode fazer por comando. O Golem nunca recebe permissão: os dois comandos
 * liberados são executados aqui, direto, e todo o resto é recusado.
 *
 * <p>Também entrega ao Golem, e só a ele, os pedidos que os donos fazem com {@code /golem}.
 */
public final class GolemGuard implements ModInitializer {
	private static final Logger LOGGER = LoggerFactory.getLogger("golem-guard");
	private static final String PREFIX = "[golem-guard] ";

	/** Segundos entre dois pedidos do mesmo dono. */
	private static final long REQUEST_COOLDOWN = 1;

	private static volatile State state;
	/** O pedido que o próprio guard está mandando agora. */
	private static volatile ClientboundSystemChatPacket relaying;

	private record State(GuardConfig config, Cooldown kill, Cooldown tp, Cooldown request) {}

	@Override
	public void onInitialize() {
		try {
			configure(GuardConfig.load(FabricLoader.getInstance().getConfigDir().resolve("golem-guard.json")));
		} catch (IOException e) {
			throw new IllegalStateException(PREFIX + "não foi possível ler a configuração", e);
		}
		// Só para aparecer no autocompletar dos donos. O pedido é atendido em handleRequest, antes de
		// chegar aqui: assim /execute, placas e blocos de comando não pedem em nome de um dono.
		CommandRegistrationCallback.EVENT.register((dispatcher, context, selection) -> dispatcher.register(
				Commands.literal("golem").requires(PermissionPredicates.custom(c -> isOwner(c.uuid()), false))
						.then(Commands.argument("pedido", StringArgument.greedyString()).executes(c -> {
							c.getSource().sendFailure(Component.literal(PREFIX + "o próprio dono precisa digitar /golem"));
							return 0;
						}))));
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
				new Cooldown(config.tpCooldownSeconds(), System::nanoTime),
				new Cooldown(REQUEST_COOLDOWN, System::nanoTime));
		if (config.golems().isEmpty()) {
			LOGGER.warn("Nenhum Golem configurado: o guard não está limitando ninguém.");
		} else {
			LOGGER.info("Limitando {} Golem(s). Donos que podem usar /golem: {}.", config.golems().size(), config.owners().size());
		}
	}

	public static boolean isGolem(UUID id) {
		State s = state;
		return s != null && s.config().golems().contains(id);
	}

	/** Este jogo é o do Golem, e o endereço é da rede local? Ver {@link LanLogin}. */
	public static boolean joinsAsLan(SocketAddress address) {
		State s = state;
		return s != null && s.config().joinLanWithoutAccount() && LanLogin.isLocal(address);
	}

	/** Por que o jogo do Golem não entrou, com a chave da mensagem: ela não muda com o idioma. */
	public static void logRefusal(Component reason) {
		State s = state;
		if (s == null || !s.config().joinLanWithoutAccount()) return;
		String key = reason.getContents() instanceof TranslatableContents t ? t.getKey() : "";
		LOGGER.warn("NÃO ENTROU [{}] {}", key, reason.getString().replaceAll("\\p{Cntrl}+", " "));
	}

	private static boolean isOwner(UUID id) {
		State s = state;
		return s != null && s.config().owners().contains(id);
	}

	public static boolean isRequest(String command) {
		return command.equals("golem") || command.startsWith("golem ");
	}

	/** Trata um {@code /golem} digitado por quem não é Golem. Chamado na thread do servidor. */
	public static void handleRequest(ServerPlayer from, String command) {
		String raw = command.substring("golem".length());
		if (!isOwner(from.getUUID())) {
			refuse(from, raw, "só os donos do Golem podem usar /golem");
			return;
		}
		List<ServerPlayer> golems = from.level().getServer().getPlayerList().getPlayers().stream()
				.filter(p -> isGolem(p.getUUID())).toList();
		switch (RequestPolicy.decide(raw, golems.stream().map(GolemGuard::name).toList())) {
			case RequestPolicy.Deny deny -> refuse(from, raw, deny.reason());
			case RequestPolicy.Relay relay -> {
				boolean stop = RequestPolicy.isStop(relay.text());
				long left = stop ? 0 : state.request().remainingSeconds(from.getUUID());
				if (left > 0) {
					refuse(from, raw, "aguarde " + left + " s");
					return;
				}
				if (!stop) state.request().markUsed(from.getUUID());
				golems.stream().filter(g -> name(g).equals(relay.golem())).findFirst()
						.ifPresent(golem -> relay(from, golem, relay.text()));
			}
		}
	}

	private static void relay(ServerPlayer from, ServerPlayer golem, String text) {
		relaying = new ClientboundSystemChatPacket(
				Component.literal(RequestPolicy.line(from.getUUID(), name(from), text)), false);
		try {
			golem.connection.send(relaying);
		} finally {
			relaying = null;
		}
		LOGGER.info("PEDIDO {} -> {}: {}", name(from), name(golem), text);
		from.sendSystemMessage(Component.literal(PREFIX + "entregue a " + name(golem) + "."));
	}

	private static void refuse(ServerPlayer from, String raw, String reason) {
		String text = RequestPolicy.clean(raw);
		LOGGER.info("RECUSADO {}: /golem {} ({})", name(from),
				text.substring(0, Math.min(text.length(), RequestPolicy.MAX_LENGTH)), reason);
		from.sendSystemMessage(Component.literal(PREFIX + reason + "."));
	}

	/**
	 * Se esta mensagem ao Golem tem a marca de pedido sem ter saído de {@link #relay}. Procura na
	 * mensagem inteira, ainda sem traduzir: um bicho batizado em modo criativo leva qualquer texto
	 * para a mensagem de morte dele.
	 */
	public static boolean isForgedRequest(ServerPlayer to, ClientboundSystemChatPacket packet) {
		if (packet == relaying || !isGolem(to.getUUID())) return false;
		boolean forged = ComponentSerialization.CODEC
				.encodeStart(to.registryAccess().createSerializationContext(JsonOps.INSTANCE), packet.content())
				.result().map(json -> json.toString().indexOf(RequestPolicy.SEAL) >= 0).orElse(true);
		if (forged) LOGGER.warn("IMITAÇÃO descartada: mensagem a {} com a marca de pedido.", name(to));
		return forged;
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
